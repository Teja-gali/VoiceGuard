"""Verify live VoiceGuard Vercel backend inference with secure local authentication.

Authenticates locally via hidden terminal input (password, email OTP, or bearer token)
so credentials never enter chat or log files, runs end-to-end AASIST, ECAPA-TDNN,
Combined, History persistence, and payload-limit checks against the live Vercel API,
and cleans up any temporary test history records created during the run.
"""

from __future__ import annotations

import argparse
import getpass
import json
import sys
import time
from pathlib import Path
from typing import Any

import httpx

SCRIPT_DIR = Path(__file__).resolve().parent
BACKEND_ROOT = SCRIPT_DIR.parent
REPO_ROOT = BACKEND_ROOT.parent

DEFAULT_BASE_URL = "https://voice-guard-jade.vercel.app"
DEFAULT_AUDIO_CANDIDATES = (
    Path(
        r"C:\Users\galiv\.gemini\antigravity\brain\833b9993-c0d6-46a7-9d37-3665a2d74d8e\scratch\audit_audio"
    ),
    REPO_ROOT / "audit_audio",
)

REQUIRED_CLIPS = (
    "genuine_spkA_1.wav",
    "genuine_spkA_2.wav",
    "genuine_spkB_1.wav",
    "spoof_asv19.wav",
    "genuine_spkA_1.webm",
    "long_genuine_9s.wav",
)


def _read_env_file(path: Path) -> dict[str, str]:
    vals: dict[str, str] = {}
    if not path.is_file():
        return vals
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        vals[k.strip()] = v.strip().strip('"').strip("'")
    return vals


def resolve_supabase_config(
    explicit_url: str | None = None,
    explicit_key: str | None = None,
) -> tuple[str, str]:
    """Load public Supabase URL and publishable key from local project env files."""
    fe_env = _read_env_file(REPO_ROOT / "frontend" / ".env.local")
    be_env = _read_env_file(BACKEND_ROOT / ".env")

    supa_url = (
        explicit_url
        or fe_env.get("VITE_SUPABASE_URL")
        or be_env.get("SUPABASE_URL")
        or ""
    ).strip().rstrip("/")
    supa_key = (
        explicit_key
        or fe_env.get("VITE_SUPABASE_PUBLISHABLE_KEY")
        or be_env.get("SUPABASE_PUBLISHABLE_KEY")
        or ""
    ).strip()

    if not supa_url or not supa_key:
        raise RuntimeError(
            "Missing Supabase public configuration. Ensure frontend/.env.local or "
            "backend/.env defines SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY."
        )
    return supa_url, supa_key


def resolve_audio_dir(explicit_dir: str | None) -> Path:
    candidates = [Path(explicit_dir)] if explicit_dir else list(DEFAULT_AUDIO_CANDIDATES)
    for cand in candidates:
        if cand.is_dir() and all((cand / name).is_file() for name in REQUIRED_CLIPS):
            return cand
    raise RuntimeError(
        "Required test audio clips were not found. Pass --audio-dir <path> containing: "
        + ", ".join(REQUIRED_CLIPS)
    )


def _authenticate_password(client: httpx.Client, supa_url: str, supa_key: str) -> str:
    email = input("Verified VoiceGuard email: ").strip()
    if not email:
        raise RuntimeError("Email is required.")
    password = getpass.getpass("Password (hidden input, not stored): ")
    if not password:
        raise RuntimeError("Password is required.")

    resp = client.post(
        f"{supa_url}/auth/v1/token?grant_type=password",
        headers={"apikey": supa_key, "Content-Type": "application/json"},
        json={"email": email, "password": password},
    )
    del password
    if resp.status_code != 200:
        detail = ""
        try:
            err_j = resp.json()
            detail = err_j.get("error_description") or err_j.get("msg") or err_j.get("error_code") or ""
        except Exception:
            detail = resp.text[:200]
        raise RuntimeError(f"Supabase password sign-in failed (HTTP {resp.status_code}): {detail}")

    token = resp.json().get("access_token")
    if not token:
        raise RuntimeError("Supabase sign-in succeeded without an access token.")
    return str(token)


def _authenticate_otp(client: httpx.Client, supa_url: str, supa_key: str) -> str:
    email = input("Email address you control (existing or temporary test): ").strip()
    if not email:
        raise RuntimeError("Email is required.")

    otp_req = client.post(
        f"{supa_url}/auth/v1/otp",
        headers={"apikey": supa_key, "Content-Type": "application/json"},
        json={"email": email, "create_user": True},
    )
    if otp_req.status_code not in (200, 204):
        raise RuntimeError(f"Failed to send email OTP (HTTP {otp_req.status_code}): {otp_req.text[:200]}")

    print("Check your inbox for the 6-digit OTP code from Supabase Auth.")
    otp_code = getpass.getpass("Enter OTP code (hidden input): ").strip()
    if not otp_code:
        raise RuntimeError("OTP code is required.")

    last_err = ""
    for verify_type in ("email", "magiclink", "signup"):
        verify_resp = client.post(
            f"{supa_url}/auth/v1/verify",
            headers={"apikey": supa_key, "Content-Type": "application/json"},
            json={"email": email, "token": otp_code, "type": verify_type},
        )
        if verify_resp.status_code == 200:
            token = verify_resp.json().get("access_token")
            if token:
                return str(token)
        last_err = f"HTTP {verify_resp.status_code}: {verify_resp.text[:160]}"

    raise RuntimeError(f"OTP verification failed ({last_err}).")


def _authenticate_temp_signup(client: httpx.Client, supa_url: str, supa_key: str) -> tuple[str, str]:
    """Create a temporary account with a user-controlled email, wait for confirmation, and sign in."""
    email = input("Email address you control for temporary test account: ").strip()
    if not email:
        raise RuntimeError("Email is required.")
    password = getpass.getpass("Temporary test password (min 8 chars, hidden): ")
    if len(password) < 8:
        raise RuntimeError("Temporary password must be at least 8 characters.")

    su = client.post(
        f"{supa_url}/auth/v1/signup",
        headers={"apikey": supa_key, "Content-Type": "application/json"},
        json={"email": email, "password": password, "data": {"full_name": "VoiceGuard Temp Tester"}},
    )
    if su.status_code not in (200, 201):
        raise RuntimeError(f"Temp signup failed (HTTP {su.status_code}): {su.text[:200]}")

    su_json = su.json()
    token = su_json.get("access_token") or (su_json.get("session") or {}).get("access_token")
    if not token:
        print(
            "\nConfirmation email sent. Click the verification link in your inbox, "
            "then press Enter here to sign in..."
        )
        input()
        resp = client.post(
            f"{supa_url}/auth/v1/token?grant_type=password",
            headers={"apikey": supa_key, "Content-Type": "application/json"},
            json={"email": email, "password": password},
        )
        if resp.status_code != 200:
            del password
            raise RuntimeError(
                f"Sign-in after email confirmation failed (HTTP {resp.status_code}): {resp.text[:200]}"
            )
        token = resp.json().get("access_token")

    if not token:
        del password
        raise RuntimeError("Temporary account login did not return an access token.")
    return str(token), password


def _authenticate_token() -> str:
    token = getpass.getpass("Paste Supabase Bearer access_token (hidden input): ").strip()
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    if not token or token.count(".") != 2:
        raise RuntimeError("Expected a valid JWT access_token.")
    return token


def authenticate_locally(
    client: httpx.Client, supa_url: str, supa_key: str, mode: str | None
) -> tuple[str, str | None]:
    """Acquire a short-lived user JWT strictly in memory without echoing secrets."""
    chosen = mode
    if not chosen:
        print("\nSelect local authentication method (credentials stay in memory only):")
        print("  1) Existing verified VoiceGuard account (email + hidden password)")
        print("  2) Temporary test account with email you control (auto-deleted after tests)")
        print("  3) One-time email OTP code (passwordless)")
        print("  4) Existing session JWT (hidden paste, e.g. if signed in with Google)")
        choice = input("Choice [1/2/3/4]: ").strip() or "1"
        chosen = {"1": "password", "2": "temp-signup", "3": "otp", "4": "token"}.get(choice, "")
        if not chosen:
            raise RuntimeError(f"Unsupported choice: {choice!r}")

    if chosen == "password":
        return _authenticate_password(client, supa_url, supa_key), None
    if chosen == "temp-signup":
        return _authenticate_temp_signup(client, supa_url, supa_key)
    if chosen == "otp":
        return _authenticate_otp(client, supa_url, supa_key), None
    if chosen == "token":
        return _authenticate_token(), None
    raise RuntimeError(f"Invalid --auth mode: {chosen}")


def _timed_post(client: httpx.Client, url: str, **kwargs: Any) -> tuple[httpx.Response, float]:
    t0 = time.perf_counter()
    resp = client.post(url, **kwargs)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    return resp, elapsed_ms


def run_verification_suite(
    *,
    base_url: str,
    audio_dir: Path,
    supa_url: str,
    supa_key: str,
    auth_mode: str | None,
    keep_history: bool,
    check_size_limit: bool,
) -> dict[str, Any]:
    timeout = httpx.Timeout(120.0, connect=30.0, read=120.0, write=120.0)
    results: dict[str, Any] = {
        "base_url": base_url,
        "checks": {},
        "cleanup": {},
        "all_passed": False,
    }
    created_history_ids: list[str] = []

    with httpx.Client(timeout=timeout) as client:
        # Public readiness & unauth gate first
        t0 = time.perf_counter()
        health_resp = client.get(f"{base_url}/api/health")
        health_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        db_resp = client.get(f"{base_url}/api/health/db")
        unauth_resp = client.post(
            f"{base_url}/api/detection/analyze",
            files={"file": ("small.wav", b"RIFF" + b"\x00" * 100, "audio/wav")},
        )

        health_json = health_resp.json() if health_resp.status_code == 200 else {}
        db_json = db_resp.json() if db_resp.status_code == 200 else {}
        results["checks"]["health"] = {
            "status": health_resp.status_code,
            "client_ms": health_ms,
            "models_ready": bool((health_json.get("models") or {}).get("ready")),
            "db_status": (health_json.get("database") or {}).get("status"),
            "vercel_cache": health_resp.headers.get("x-vercel-cache"),
            "passed": health_resp.status_code == 200 and bool((health_json.get("models") or {}).get("ready")),
        }
        results["checks"]["health_db"] = {
            "status": db_resp.status_code,
            "db_latency_ms": db_json.get("latency_ms"),
            "tables_present": db_json.get("tables_present"),
            "passed": db_resp.status_code == 200 and db_json.get("status") == "ok",
        }
        results["checks"]["unauth_gate"] = {
            "status": unauth_resp.status_code,
            "passed": unauth_resp.status_code == 401,
        }

        token, temp_password = authenticate_locally(client, supa_url, supa_key, auth_mode)
        auth_headers = {"Authorization": f"Bearer {token}"}
        token = ""  # Drop reference outside header dict

        try:
            # 1. Quick Voice Analysis — Genuine WAV
            r_gen, ms_gen = _timed_post(
                client,
                f"{base_url}/api/detection/analyze",
                headers=auth_headers,
                files={
                    "file": (
                        "genuine_spkA_1.wav",
                        (audio_dir / "genuine_spkA_1.wav").read_bytes(),
                        "audio/wav",
                    )
                },
            )
            j_gen = r_gen.json() if r_gen.status_code == 200 else {}
            results["checks"]["quick_genuine_wav"] = {
                "status": r_gen.status_code,
                "result": j_gen.get("result"),
                "raw_score": j_gen.get("raw_score"),
                "spoof_logit": j_gen.get("spoof_logit"),
                "processing_time_ms": j_gen.get("processing_time_ms"),
                "client_ms": ms_gen,
                "has_receipt_token": bool(j_gen.get("receipt_token")),
                "passed": (
                    r_gen.status_code == 200
                    and j_gen.get("result") == "genuine"
                    and bool(j_gen.get("receipt_token"))
                ),
            }

            # 2. AI-Generated / Spoof WAV
            r_spoof, ms_spoof = _timed_post(
                client,
                f"{base_url}/api/detection/analyze",
                headers=auth_headers,
                files={
                    "file": (
                        "spoof_asv19.wav",
                        (audio_dir / "spoof_asv19.wav").read_bytes(),
                        "audio/wav",
                    )
                },
            )
            j_spoof = r_spoof.json() if r_spoof.status_code == 200 else {}
            results["checks"]["spoof_wav"] = {
                "status": r_spoof.status_code,
                "result": j_spoof.get("result"),
                "raw_score": j_spoof.get("raw_score"),
                "spoof_logit": j_spoof.get("spoof_logit"),
                "processing_time_ms": j_spoof.get("processing_time_ms"),
                "client_ms": ms_spoof,
                "passed": r_spoof.status_code == 200 and j_spoof.get("result") == "spoof",
            }

            # 3. Compressed WebM/Opus format check
            r_webm, ms_webm = _timed_post(
                client,
                f"{base_url}/api/detection/analyze",
                headers=auth_headers,
                files={
                    "file": (
                        "genuine_spkA_1.webm",
                        (audio_dir / "genuine_spkA_1.webm").read_bytes(),
                        "audio/webm",
                    )
                },
            )
            j_webm = r_webm.json() if r_webm.status_code == 200 else {}
            results["checks"]["genuine_webm"] = {
                "status": r_webm.status_code,
                "result": j_webm.get("result"),
                "source_format": (j_webm.get("audio_metadata") or {}).get("source_format"),
                "processing_time_ms": j_webm.get("processing_time_ms"),
                "client_ms": ms_webm,
                "passed": r_webm.status_code == 200 and j_webm.get("result") in ("genuine", "spoof"),
            }

            # 4. Full-recording multi-window scan (9s clip)
            r_long, ms_long = _timed_post(
                client,
                f"{base_url}/api/detection/analyze?analysis_mode=full_recording",
                headers=auth_headers,
                files={
                    "file": (
                        "long_genuine_9s.wav",
                        (audio_dir / "long_genuine_9s.wav").read_bytes(),
                        "audio/wav",
                    )
                },
            )
            j_long = r_long.json() if r_long.status_code == 200 else {}
            results["checks"]["full_recording_9s"] = {
                "status": r_long.status_code,
                "result": j_long.get("result"),
                "window_count": j_long.get("window_count"),
                "processing_time_ms": j_long.get("processing_time_ms"),
                "client_ms": ms_long,
                "passed": r_long.status_code == 200 and (j_long.get("window_count") or 0) >= 2,
            }

            # 5. Audio Comparison (ECAPA-TDNN same + different speaker)
            r_spk_same, ms_spk_same = _timed_post(
                client,
                f"{base_url}/api/speaker/verify",
                headers=auth_headers,
                files={
                    "file1": ("genuine_spkA_1.wav", (audio_dir / "genuine_spkA_1.wav").read_bytes(), "audio/wav"),
                    "file2": ("genuine_spkA_2.wav", (audio_dir / "genuine_spkA_2.wav").read_bytes(), "audio/wav"),
                },
            )
            j_spk_same = r_spk_same.json() if r_spk_same.status_code == 200 else {}
            results["checks"]["speaker_compare_same"] = {
                "status": r_spk_same.status_code,
                "result": j_spk_same.get("result"),
                "cosine_similarity": j_spk_same.get("cosine_similarity"),
                "processing_time_ms": j_spk_same.get("processing_time_ms"),
                "client_ms": ms_spk_same,
                "passed": r_spk_same.status_code == 200 and j_spk_same.get("result") == "same_speaker",
            }

            r_spk_diff, ms_spk_diff = _timed_post(
                client,
                f"{base_url}/api/speaker/verify",
                headers=auth_headers,
                files={
                    "file1": ("genuine_spkA_1.wav", (audio_dir / "genuine_spkA_1.wav").read_bytes(), "audio/wav"),
                    "file2": ("genuine_spkB_1.wav", (audio_dir / "genuine_spkB_1.wav").read_bytes(), "audio/wav"),
                },
            )
            j_spk_diff = r_spk_diff.json() if r_spk_diff.status_code == 200 else {}
            results["checks"]["speaker_compare_different"] = {
                "status": r_spk_diff.status_code,
                "result": j_spk_diff.get("result"),
                "cosine_similarity": j_spk_diff.get("cosine_similarity"),
                "processing_time_ms": j_spk_diff.get("processing_time_ms"),
                "client_ms": ms_spk_diff,
                "passed": r_spk_diff.status_code == 200 and j_spk_diff.get("result") == "different_speaker",
            }

            # 6. Combined Analysis (Same speaker, Different speaker, and Genuine vs Spoof)
            r_comb_same, ms_comb_same = _timed_post(
                client,
                f"{base_url}/api/analysis/combined",
                headers=auth_headers,
                files={
                    "file1": ("genuine_spkA_1.wav", (audio_dir / "genuine_spkA_1.wav").read_bytes(), "audio/wav"),
                    "file2": ("genuine_spkA_2.wav", (audio_dir / "genuine_spkA_2.wav").read_bytes(), "audio/wav"),
                },
            )
            j_comb_same = r_comb_same.json() if r_comb_same.status_code == 200 else {}
            results["checks"]["combined_same_genuine"] = {
                "status": r_comb_same.status_code,
                "assessment_code": j_comb_same.get("assessment_code"),
                "combined_assessment": j_comb_same.get("combined_assessment"),
                "speaker_similarity": (j_comb_same.get("speaker_verification") or {}).get("cosine_similarity"),
                "total_ms": (j_comb_same.get("processing_times_ms") or {}).get("total_ms"),
                "client_ms": ms_comb_same,
                "has_receipt_token": bool(j_comb_same.get("receipt_token")),
                "passed": (
                    r_comb_same.status_code == 200
                    and j_comb_same.get("assessment_code") == "low_apparent_risk"
                    and bool(j_comb_same.get("receipt_token"))
                ),
            }

            r_comb_diff, ms_comb_diff = _timed_post(
                client,
                f"{base_url}/api/analysis/combined",
                headers=auth_headers,
                files={
                    "file1": ("genuine_spkA_1.wav", (audio_dir / "genuine_spkA_1.wav").read_bytes(), "audio/wav"),
                    "file2": ("genuine_spkB_1.wav", (audio_dir / "genuine_spkB_1.wav").read_bytes(), "audio/wav"),
                },
            )
            j_comb_diff = r_comb_diff.json() if r_comb_diff.status_code == 200 else {}
            results["checks"]["combined_different_genuine"] = {
                "status": r_comb_diff.status_code,
                "assessment_code": j_comb_diff.get("assessment_code"),
                "speaker_similarity": (j_comb_diff.get("speaker_verification") or {}).get("cosine_similarity"),
                "total_ms": (j_comb_diff.get("processing_times_ms") or {}).get("total_ms"),
                "client_ms": ms_comb_diff,
                "passed": (
                    r_comb_diff.status_code == 200
                    and j_comb_diff.get("assessment_code") == "speaker_mismatch"
                ),
            }

            r_comb_spoof, ms_comb_spoof = _timed_post(
                client,
                f"{base_url}/api/analysis/combined",
                headers=auth_headers,
                files={
                    "file1": ("genuine_spkA_1.wav", (audio_dir / "genuine_spkA_1.wav").read_bytes(), "audio/wav"),
                    "file2": ("spoof_asv19.wav", (audio_dir / "spoof_asv19.wav").read_bytes(), "audio/wav"),
                },
            )
            j_comb_spoof = r_comb_spoof.json() if r_comb_spoof.status_code == 200 else {}
            suspected_res = (j_comb_spoof.get("suspected_authenticity") or {}).get("result")
            results["checks"]["combined_spoof"] = {
                "status": r_comb_spoof.status_code,
                "assessment_code": j_comb_spoof.get("assessment_code"),
                "suspected_result": suspected_res,
                "total_ms": (j_comb_spoof.get("processing_times_ms") or {}).get("total_ms"),
                "client_ms": ms_comb_spoof,
                "passed": (
                    r_comb_spoof.status_code == 200
                    and suspected_res == "spoof"
                    and j_comb_spoof.get("assessment_code")
                    in ("possible_voice_cloning", "suspected_synthetic_audio")
                ),
            }

            # 7. Automatic History Persistence Round-Trip using receipt_token
            receipt_token = j_gen.get("receipt_token")
            if receipt_token:
                r_save, ms_save = _timed_post(
                    client,
                    f"{base_url}/api/history",
                    headers=auth_headers,
                    json={
                        "receipt_token": receipt_token,
                        "title": "Vercel Live Verification Smoke Check",
                    },
                )
                j_save = r_save.json() if r_save.status_code in (200, 201) else {}
                saved_id = (j_save.get("item") or {}).get("id")
                if saved_id and j_save.get("created", True):
                    created_history_ids.append(str(saved_id))

                r_get = (
                    client.get(f"{base_url}/api/history/{saved_id}", headers=auth_headers)
                    if saved_id
                    else None
                )
                results["checks"]["history_persistence"] = {
                    "save_status": r_save.status_code,
                    "fetch_status": r_get.status_code if r_get is not None else None,
                    "client_ms": ms_save,
                    "passed": (
                        r_save.status_code in (200, 201)
                        and bool(saved_id)
                        and r_get is not None
                        and r_get.status_code == 200
                    ),
                }
            else:
                results["checks"]["history_persistence"] = {
                    "passed": False,
                    "error": "Missing receipt_token from /api/detection/analyze",
                }

            # 8. Vercel Hobby Edge Request Payload Limit (> 4.5 MB)
            if check_size_limit:
                oversized = b"\x00" * 4_800_000  # > 4.5 MB Vercel Hobby ceiling
                try:
                    sz_resp, sz_ms = _timed_post(
                        client,
                        f"{base_url}/api/detection/analyze",
                        headers=auth_headers,
                        files={"file": ("oversized_4_8mb.wav", oversized, "audio/wav")},
                    )
                    results["checks"]["vercel_request_size_limit"] = {
                        "payload_bytes": len(oversized),
                        "status": sz_resp.status_code,
                        "client_ms": sz_ms,
                        "vercel_rejected_413": sz_resp.status_code == 413,
                        "note": (
                            "Vercel Hobby rejects bodies > 4.5 MB with HTTP 413 before FastAPI "
                            "(FastAPI MAX_AUDIO_UPLOAD_BYTES=15 MB applies on non-Vercel hosts)."
                        ),
                        "passed": sz_resp.status_code == 413,
                    }
                except httpx.HTTPError as exc:
                    results["checks"]["vercel_request_size_limit"] = {
                        "payload_bytes": len(oversized),
                        "error": type(exc).__name__,
                        "passed": False,
                    }
        finally:
            if not keep_history and created_history_ids:
                deleted_count = 0
                for rec_id in created_history_ids:
                    d_resp = client.delete(
                        f"{base_url}/api/history/{rec_id}",
                        headers=auth_headers,
                    )
                    if d_resp.status_code == 200:
                        deleted_count += 1
                results["cleanup"]["test_history_records_created"] = len(created_history_ids)
                results["cleanup"]["test_history_records_deleted"] = deleted_count

            if temp_password:
                del_acct = client.post(
                    f"{base_url}/api/account/delete",
                    headers=auth_headers,
                    json={"password": temp_password, "confirmation_phrase": "DELETE MY ACCOUNT"},
                )
                temp_password = ""
                results["cleanup"]["temp_account_deleted"] = del_acct.status_code == 200
            auth_headers.clear()

    results["all_passed"] = all(bool(item.get("passed")) for item in results["checks"].values())
    return results


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Run authenticated live VoiceGuard verification against Vercel without exposing credentials."
    )
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="Deployed backend URL")
    parser.add_argument("--audio-dir", default=None, help="Directory with test audio clips")
    parser.add_argument(
        "--auth",
        choices=("password", "temp-signup", "otp", "token"),
        default=None,
        help="Authentication mode (default: interactive prompt)",
    )
    parser.add_argument("--supabase-url", default=None, help="Override Supabase project URL")
    parser.add_argument("--supabase-key", default=None, help="Override Supabase publishable key")
    parser.add_argument(
        "--keep-history",
        action="store_true",
        help="Keep test analysis_history record instead of deleting it automatically",
    )
    parser.add_argument(
        "--skip-size-limit",
        action="store_true",
        help="Skip sending a 4.8 MB test payload to verify Vercel edge 413 limit",
    )
    parser.add_argument(
        "--output-json",
        default=None,
        help="Optional file path to save the sanitized non-secret verification report",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        supa_url, supa_key = resolve_supabase_config(args.supabase_url, args.supabase_key)
        audio_dir = resolve_audio_dir(args.audio_dir)
        report = run_verification_suite(
            base_url=args.base_url.rstrip("/"),
            audio_dir=audio_dir,
            supa_url=supa_url,
            supa_key=supa_key,
            auth_mode=args.auth,
            keep_history=args.keep_history,
            check_size_limit=not args.skip_size_limit,
        )
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    formatted = json.dumps(report, indent=2)
    print("\n=== VoiceGuard Live Vercel Verification Report ===")
    print(formatted)
    if args.output_json:
        Path(args.output_json).write_text(formatted + "\n", encoding="utf-8")
    return 0 if report["all_passed"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
