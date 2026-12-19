"""Comprehensive tests for server-side persistent guest free-trial enforcement."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import io
from pathlib import Path
import threading
import wave

from fastapi.concurrency import run_in_threadpool
from fastapi.testclient import TestClient
import numpy as np
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.auth.guest_trial import (
    GUEST_COOKIE_NAME,
    GUEST_HEADER_NAME,
    GuestQuotaError,
    hash_guest_id,
    sign_guest_id,
    verify_guest_token,
)
from app.config import settings
from app.database.models import GuestTrial
from app.database.repositories.guest_trials import GuestTrialRepository
from app.main import create_app
from app.utils.audio import AudioValidationError
from tests.auth_test_helper import install_test_jwt_auth


def _make_wav_bytes(duration_sec: float = 1.5, sample_rate: int = 16000) -> bytes:
    n = int(sample_rate * duration_sec)
    t = np.linspace(0.0, duration_sec, n, endpoint=False, dtype=np.float32)
    sig = 0.25 * np.sin(2.0 * np.pi * 165.0 * t)
    pcm = (sig * 32767.0).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()


class _SqliteGuestDbManager:
    """Thread-safe SQLite DatabaseManager test double running real SQLAlchemy ORM queries."""

    def __init__(self, db_path: Path) -> None:
        self.database_url = f"sqlite:///{db_path.as_posix()}"
        self.is_configured = True
        self._lock = threading.Lock()
        self._engine = create_engine(
            self.database_url,
            connect_args={"check_same_thread": False},
            future=True,
        )
        GuestTrial.__table__.create(bind=self._engine, checkfirst=True)
        self._factory = sessionmaker(
            bind=self._engine,
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )

    def session(self):
        return self._factory()

    async def run_in_session(self, fn):
        def _exec():
            with self._lock:
                with self._factory() as db:
                    try:
                        out = fn(db)
                        db.commit()
                        return out
                    except Exception:
                        db.rollback()
                        raise

        return await run_in_threadpool(_exec)

    def count_rows(self) -> int:
        with self._factory() as db:
            return len(db.execute(select(GuestTrial)).scalars().all())

    def get_row(self, guest_id_hash: str) -> GuestTrial | None:
        with self._factory() as db:
            return db.execute(
                select(GuestTrial).where(GuestTrial.guest_id_hash == guest_id_hash)
            ).scalar_one_or_none()

    def dispose(self) -> None:
        self._engine.dispose()


def test_guest_token_hmac_signing_and_tamper_rejection():
    gid = "a" * 32
    tok = sign_guest_id(gid)
    assert verify_guest_token(tok) == gid
    # Forged signature rejected
    tampered = f"{gid}.{'0' * 64}"
    assert verify_guest_token(tampered) is None
    # Modified UUID rejected
    other = f"{'b' * 32}.{tok.split('.')[1]}"
    assert verify_guest_token(other) is None
    # Malformed shapes rejected
    assert verify_guest_token("") is None
    assert verify_guest_token("not-a-token") is None


def test_guest_quota_two_shared_successes_third_blocked_and_zero_receipts(tmp_path: Path):
    db = _SqliteGuestDbManager(tmp_path / "guest_trial.db")
    wav = _make_wav_bytes()
    app = create_app()
    try:
        with TestClient(app) as client:
            app.state.db_manager = db

            # 1. Initial quota read mints HttpOnly cookie & does NOT create a DB row
            q0 = client.get("/api/guest/quota")
            assert q0.status_code == 200
            q0_body = q0.json()
            assert q0_body["limit"] == 2
            assert q0_body["used"] == 0
            assert q0_body["remaining"] == 2
            assert q0_body["exhausted"] is False
            assert q0_body["bypass"] is False
            guest_token = q0_body["guest_token"]
            assert verify_guest_token(guest_token) is not None
            assert GUEST_COOKIE_NAME in q0.cookies
            assert q0.headers.get(GUEST_HEADER_NAME) == guest_token
            assert "httponly" in q0.headers.get("set-cookie", "").lower()
            assert db.count_rows() == 0

            # 2. Failed/corrupted audio does NOT consume a credit
            bad = client.post(
                "/api/detection/analyze",
                files={"file": ("corrupt.wav", b"not-valid-audio", "audio/wav")},
            )
            assert bad.status_code == 400
            q_after_fail = client.get("/api/guest/quota").json()
            assert q_after_fail["remaining"] == 2
            assert q_after_fail["used"] == 0

            # 3. Empty file rejected before reservation
            empty = client.post(
                "/api/detection/analyze",
                files={"file": ("empty.wav", b"", "audio/wav")},
            )
            assert empty.status_code == 400
            assert client.get("/api/guest/quota").json()["remaining"] == 2

            # 4. Success #1: Quick Analysis (AASIST) consumes 1st credit, returns NO receipt_token
            r1 = client.post(
                "/api/detection/analyze",
                files={"file": ("sample1.wav", wav, "audio/wav")},
            )
            assert r1.status_code == 200
            b1 = r1.json()
            assert b1["result"] in {"genuine", "spoof"}
            assert b1["receipt_token"] is None
            assert b1["guest_quota"]["used"] == 1
            assert b1["guest_quota"]["remaining"] == 1
            assert b1["guest_quota"]["exhausted"] is False
            assert r1.headers.get("x-guest-quota-remaining") == "1"

            # Simulated page refresh re-reads authoritative DB count (1 remaining)
            q1 = client.get("/api/guest/quota").json()
            assert q1["used"] == 1
            assert q1["remaining"] == 1

            # 5. Success #2: Combined Audio Comparison counts as ONE shared credit (remaining -> 0)
            r2 = client.post(
                "/api/analysis/combined",
                files={
                    "file1": ("ref.wav", wav, "audio/wav"),
                    "file2": ("test.wav", wav, "audio/wav"),
                },
            )
            assert r2.status_code == 200
            b2 = r2.json()
            assert b2["receipt_token"] is None
            assert b2["guest_quota"]["used"] == 2
            assert b2["guest_quota"]["remaining"] == 0
            assert b2["guest_quota"]["exhausted"] is True
            assert r2.headers.get("x-guest-quota-remaining") == "0"

            # 6. Attempt #3 across ANY analysis endpoint is blocked with 403 BEFORE inference
            r3_det = client.post("/api/detection/analyze", files={"file": ("s3.wav", wav, "audio/wav")})
            assert r3_det.status_code == 403
            assert r3_det.json()["code"] == "GUEST_QUOTA_EXHAUSTED"
            assert r3_det.json()["remaining"] == 0

            r3_spk = client.post(
                "/api/speaker/verify",
                files={"file1": ("a.wav", wav, "audio/wav"), "file2": ("b.wav", wav, "audio/wav")},
            )
            assert r3_spk.status_code == 403
            assert r3_spk.json()["code"] == "GUEST_QUOTA_EXHAUSTED"

            r3_cmb = client.post(
                "/api/analysis/combined",
                files={"file1": ("a.wav", wav, "audio/wav"), "file2": ("b.wav", wav, "audio/wav")},
            )
            assert r3_cmb.status_code == 403
            assert r3_cmb.json()["code"] == "GUEST_QUOTA_EXHAUSTED"

            # Header-only fallback (cookie stripped, e.g., Safari ITP) still enforces exhausted quota
            client.cookies.clear()
            r3_hdr = client.post(
                "/api/detection/analyze",
                headers={GUEST_HEADER_NAME: guest_token},
                files={"file": ("s3.wav", wav, "audio/wav")},
            )
            assert r3_hdr.status_code == 403
            assert r3_hdr.json()["code"] == "GUEST_QUOTA_EXHAUSTED"

            # 7. Private user routes remain strictly 401 for guests
            for private_path in (
                "/api/history",
                "/api/history/dashboard",
                "/api/reports",
                "/api/dashboard",
                "/api/preferences",
                "/api/profiles/me",
            ):
                assert client.get(private_path).status_code == 401, private_path
            assert client.post("/api/history", json={}).status_code == 401

            # 8. Signed-in user bypasses exhausted guest quota and still receives signed receipt_token
            auth_tok, _ = install_test_jwt_auth(app)
            q_auth = client.get(
                "/api/guest/quota",
                headers={"Authorization": f"Bearer {auth_tok}"},
            ).json()
            assert q_auth["bypass"] is True
            assert q_auth["remaining"] is None

            r_auth = client.post(
                "/api/detection/analyze",
                headers={"Authorization": f"Bearer {auth_tok}"},
                files={"file": ("signed_in.wav", wav, "audio/wav")},
            )
            assert r_auth.status_code == 200
            assert r_auth.json()["receipt_token"] is not None
            assert r_auth.json()["guest_quota"] is None
    finally:
        db.dispose()


def test_guest_quota_concurrency_stale_lock_and_ip_cap(tmp_path: Path):
    db = _SqliteGuestDbManager(tmp_path / "guest_concurrency.db")
    gid_hash = hash_guest_id("c" * 32)
    ip_hash = "d" * 64
    try:
        # Fill 1 completed slot
        with db.session() as s:
            GuestTrialRepository.reserve_slot(
                s, guest_id_hash=gid_hash, ip_hash=ip_hash, endpoint="detection",
                max_analyses=2, ip_daily_cap=10, lock_ttl_sec=120,
            )
            GuestTrialRepository.commit_slot(s, guest_id_hash=gid_hash, endpoint="detection", max_analyses=2)
            s.commit()

        # Two simultaneous reservations when only 1 slot remains -> exactly 1 succeeds, 1 gets 429
        results: list[str] = []
        barrier = threading.Barrier(2)

        def _worker():
            barrier.wait()
            try:
                asyncio.run(
                    db.run_in_session(
                        lambda sess: GuestTrialRepository.reserve_slot(
                            sess,
                            guest_id_hash=gid_hash,
                            ip_hash=ip_hash,
                            endpoint="detection",
                            max_analyses=2,
                            ip_daily_cap=10,
                            lock_ttl_sec=120,
                        )
                    )
                )
                results.append("reserved")
            except GuestQuotaError as exc:
                results.append(exc.code)

        t1 = threading.Thread(target=_worker)
        t2 = threading.Thread(target=_worker)
        t1.start()
        t2.start()
        t1.join()
        t2.join()
        assert sorted(results) == ["GUEST_CONCURRENCY_LIMIT", "reserved"]

        # Simulate crashed worker leaving a stale lock older than lock_ttl_sec -> automatically reclaimed
        with db.session() as s:
            row = s.execute(select(GuestTrial).where(GuestTrial.guest_id_hash == gid_hash)).scalar_one()
            row.reserved_at = datetime.now(timezone.utc) - timedelta(seconds=300)
            s.commit()

        with db.session() as s:
            reclaimed = GuestTrialRepository.reserve_slot(
                s, guest_id_hash=gid_hash, ip_hash=ip_hash, endpoint="speaker_verification",
                max_analyses=2, ip_daily_cap=10, lock_ttl_sec=120,
            )
            assert reclaimed["in_flight"] == 1
            GuestTrialRepository.release_slot(s, guest_id_hash=gid_hash)
            s.commit()

        # Secondary IP-hash daily cap blocks fresh cookies from the same network after cap reached
        with db.session() as s:
            fresh_gid = hash_guest_id("e" * 32)
            try:
                GuestTrialRepository.reserve_slot(
                    s, guest_id_hash=fresh_gid, ip_hash=ip_hash, endpoint="detection",
                    max_analyses=2, ip_daily_cap=1, lock_ttl_sec=120,
                )
                raise AssertionError("Expected GUEST_IP_RATE_LIMIT")
            except GuestQuotaError as exc:
                assert exc.status_code == 429
                assert exc.code == "GUEST_IP_RATE_LIMIT"
    finally:
        db.dispose()


def test_guest_failed_inference_releases_slot_without_consuming_credit(tmp_path: Path, monkeypatch):
    db = _SqliteGuestDbManager(tmp_path / "guest_release.db")
    wav = _make_wav_bytes()
    app = create_app()
    try:
        with TestClient(app) as client:
            app.state.db_manager = db
            orig = app.state.deepfake_service.analyze_audio_bytes

            def _boom(*args, **kwargs):
                raise AudioValidationError("Simulated decode failure")

            monkeypatch.setattr(app.state.deepfake_service, "analyze_audio_bytes", _boom)
            resp = client.post("/api/detection/analyze", files={"file": ("boom.wav", wav, "audio/wav")})
            assert resp.status_code == 400
            q = client.get("/api/guest/quota").json()
            assert q["used"] == 0
            assert q["remaining"] == 2
            row = db.get_row(hash_guest_id(verify_guest_token(q["guest_token"])))
            assert row is not None and row.in_flight_count == 0 and row.completed_count == 0

            # Restore and confirm slot works normally
            monkeypatch.setattr(app.state.deepfake_service, "analyze_audio_bytes", orig)
            ok = client.post("/api/detection/analyze", files={"file": ("ok.wav", wav, "audio/wav")})
            assert ok.status_code == 200
            assert ok.json()["guest_quota"]["remaining"] == 1
    finally:
        db.dispose()


def test_guest_db_unconfigured_fails_closed_on_quota_endpoint():
    app = create_app()
    with TestClient(app) as client:
        # Ensure DB is treated as unconfigured even if .env has a stale DSN
        app.state.db_manager.database_url = ""
        resp = client.get("/api/guest/quota")
        assert resp.status_code == 503
        assert "unavailable" in resp.json()["detail"].lower()
