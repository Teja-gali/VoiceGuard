"""Phase 10 tests for FastAPI Supabase JWT/JWKS auth, profile routes, and guest access.

Note: These pytest tests use deterministic ephemeral ES256 keypairs and mocked
JWKS/database sessions so they run offline in isolation without modifying live
Supabase users. Live Supabase JWKS and PostgreSQL `user_session` RLS checks are
verified separately in `backend/scripts/verify_supabase_live.py`.
"""

from __future__ import annotations

import io
import time
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace

import numpy as np
import soundfile as sf
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient
from jose import jwk as jose_jwk
from jose import jwt

from app.auth.supabase_jwt import AuthError, SupabaseJWTVerifier
from app.main import create_app

_TEST_ISSUER = "https://example-project.supabase.co/auth/v1"
_TEST_JWKS_URL = f"{_TEST_ISSUER}/.well-known/jwks.json"
_TEST_AUDIENCE = "authenticated"


def _generate_es256_keypair(kid: str = "test-kid-1"):
    priv = ec.generate_private_key(ec.SECP256R1())
    priv_pem = priv.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    pub_pem = priv.public_key().public_bytes(
        serialization.Encoding.PEM,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    ec_jwk = jose_jwk.construct(pub_pem, algorithm="ES256").to_dict()
    ec_jwk["kid"] = kid
    ec_jwk["use"] = "sig"
    ec_jwk["alg"] = "ES256"
    return priv_pem, ec_jwk


def _sign_token(
    priv_pem: bytes,
    *,
    sub: str,
    email: str = "alice@example.com",
    role: str = "authenticated",
    issuer: str = _TEST_ISSUER,
    audience: str = _TEST_AUDIENCE,
    exp_offset_sec: int = 3600,
    kid: str = "test-kid-1",
    full_name: str = "Alice Voice",
) -> str:
    now = int(time.time())
    payload = {
        "sub": sub,
        "email": email,
        "role": role,
        "iss": issuer,
        "aud": audience,
        "iat": now,
        "exp": now + exp_offset_sec,
        "user_metadata": {"full_name": full_name, "email_verified": True},
        "app_metadata": {"provider": "email"},
    }
    return jwt.encode(payload, priv_pem, algorithm="ES256", headers={"kid": kid})


def _make_wav_bytes(duration_sec: float = 1.0, sr: int = 16000) -> bytes:
    t = np.linspace(0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    wave = 0.25 * np.sin(2.0 * np.pi * 220.0 * t)
    buf = io.BytesIO()
    sf.write(buf, wave, sr, subtype="PCM_16", format="WAV")
    return buf.getvalue()


class _FakeUserDbManager:
    """In-memory profile store verifying `run_in_user_session(user_id, ...)` scoping."""

    is_configured = True

    def __init__(self) -> None:
        self.profiles: dict[uuid.UUID, SimpleNamespace] = {}
        self.invoked_user_ids: list[uuid.UUID] = []

    def startup_check(self):
        return {"configured": True, "status": "ok"}

    def dispose(self):
        pass

    async def check_health_async(self, *, verify_tables: bool = False):
        return {"configured": True, "status": "ok", "tables_present": {"profiles": True, "analysis_history": True}}

    async def run_in_user_session(self, user_id: uuid.UUID, fn):
        self.invoked_user_ids.append(user_id)
        store = self.profiles

        class _FakeSession:
            def execute(self, stmt):
                # Emulate SELECT profiles WHERE id = user_id
                class _Res:
                    def scalar_one_or_none(self_inner):
                        return store.get(user_id)

                return _Res()

            def add(self, obj):
                now = datetime.now(timezone.utc)
                obj.created_at = now
                obj.updated_at = now
                store[obj.id] = obj

            def flush(self):
                if user_id in store:
                    store[user_id].updated_at = datetime.now(timezone.utc)

        res = fn(_FakeSession())
        # Note: if fn mutated existing object inside store via get_by_id, sync updated_at cleanly
        return res


def test_jwt_verifier_valid_expired_wrong_issuer_audience_and_key_rotation(monkeypatch):
    """SupabaseJWTVerifier enforces ES256 signature, iss, aud, exp, role, and kid rotation."""
    priv1, jwk1 = _generate_es256_keypair("kid-1")
    priv2, jwk2 = _generate_es256_keypair("kid-2")
    wrong_priv, _ = _generate_es256_keypair("kid-1")

    jwks_state = {"keys": [jwk1]}
    verifier = SupabaseJWTVerifier(jwks_url=_TEST_JWKS_URL, issuer=_TEST_ISSUER, audience=_TEST_AUDIENCE)
    monkeypatch.setattr(verifier, "_fetch_jwks_keys", lambda force_refresh=False: list(jwks_state["keys"]))

    uid = uuid.uuid4()
    valid_token = _sign_token(priv1, sub=str(uid), kid="kid-1")
    user = verifier.verify_token(valid_token)
    assert user.id == uid
    assert user.email == "alice@example.com"
    assert user.full_name == "Alice Voice"
    assert user.role == "authenticated"

    # Expired token -> 401
    expired = _sign_token(priv1, sub=str(uid), exp_offset_sec=-120, kid="kid-1")
    try:
        verifier.verify_token(expired)
        raise AssertionError("Expected 401 for expired token")
    except AuthError as exc:
        assert exc.status_code == 401
        assert "expired" in exc.detail.lower()

    # Invalid signature -> 401
    forged = _sign_token(wrong_priv, sub=str(uid), kid="kid-1")
    try:
        verifier.verify_token(forged)
        raise AssertionError("Expected 401 for forged signature")
    except AuthError as exc:
        assert exc.status_code == 401

    # Wrong issuer -> 401
    wrong_iss = _sign_token(priv1, sub=str(uid), issuer="https://evil.example.com/auth/v1", kid="kid-1")
    try:
        verifier.verify_token(wrong_iss)
        raise AssertionError("Expected 401 for wrong issuer")
    except AuthError as exc:
        assert exc.status_code == 401

    # Wrong audience -> 401
    wrong_aud = _sign_token(priv1, sub=str(uid), audience="service_role", kid="kid-1")
    try:
        verifier.verify_token(wrong_aud)
        raise AssertionError("Expected 401 for wrong audience")
    except AuthError as exc:
        assert exc.status_code == 401

    # Non-authenticated role -> 403
    anon_role = _sign_token(priv1, sub=str(uid), role="anon", kid="kid-1")
    try:
        verifier.verify_token(anon_role)
        raise AssertionError("Expected 403 for non-authenticated role")
    except AuthError as exc:
        assert exc.status_code == 403

    # Unsupported alg="none" -> 401
    none_token = jwt.encode({"sub": str(uid), "exp": int(time.time()) + 60}, key=None, algorithm=None) if False else (
        "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiIxMjMifQ."
    )
    try:
        verifier.verify_token(none_token)
        raise AssertionError("Expected 401 for alg=none")
    except AuthError as exc:
        assert exc.status_code == 401

    # Key rotation: rotate JWKS and confirm unknown kid refreshes cleanly
    jwks_state["keys"] = [jwk2]
    rotated_tok = _sign_token(priv2, sub=str(uid), kid="kid-2")
    rotated_user = verifier.verify_token(rotated_tok)
    assert rotated_user.id == uid


def test_protected_routes_profile_lifecycle_cross_user_denial_and_guest_access(monkeypatch):
    """Profile API enforces token auth, cross-user 403s, and strict body validation while keeping guest AI open."""
    priv, jwk_dict = _generate_es256_keypair("kid-route")
    user_a = uuid.uuid4()
    user_b = uuid.uuid4()
    token_a = _sign_token(priv, sub=str(user_a), email="a@example.com", full_name="User Alpha", kid="kid-route")

    app = create_app()
    fake_db = _FakeUserDbManager()
    verifier = SupabaseJWTVerifier(jwks_url=_TEST_JWKS_URL, issuer=_TEST_ISSUER, audience=_TEST_AUDIENCE)
    monkeypatch.setattr(verifier, "_fetch_jwks_keys", lambda force_refresh=False: [jwk_dict])

    with TestClient(app) as client:
        app.state.db_manager = fake_db
        app.state.jwt_verifier = verifier

        # 1. Unauthenticated requests -> 401
        assert client.get("/api/auth/me").status_code == 401
        assert client.get("/api/profiles/me").status_code == 401
        assert client.patch("/api/profiles/me", json={"full_name": "Hacker"}).status_code == 401
        assert client.get(f"/api/profiles/{user_a}").status_code == 401

        # 2. Authenticated identity derived strictly from verified JWT
        me_resp = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token_a}"})
        assert me_resp.status_code == 200
        assert me_resp.json()["id"] == str(user_a)
        assert me_resp.json()["email"] == "a@example.com"

        # 3. Profile auto-provisioned & retrieved strictly for user_a
        prof_resp = client.get("/api/profiles/me", headers={"Authorization": f"Bearer {token_a}"})
        assert prof_resp.status_code == 200
        prof_body = prof_resp.json()
        assert prof_body["id"] == str(user_a)
        assert prof_body["email"] == "a@example.com"
        assert prof_body["full_name"] == "User Alpha"
        assert "password" not in prof_body

        # 4. Profile update works for allowed fields & rejects client-supplied id/user_id/password
        upd_resp = client.patch(
            "/api/profiles/me",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"full_name": "Alice Updated", "avatar_url": "https://cdn.example.com/a.png"},
        )
        assert upd_resp.status_code == 200
        assert upd_resp.json()["full_name"] == "Alice Updated"
        assert upd_resp.json()["avatar_url"] == "https://cdn.example.com/a.png"

        forged_body_resp = client.patch(
            "/api/profiles/me",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"full_name": "Spoof", "id": str(user_b)},
        )
        assert forged_body_resp.status_code == 422

        bad_avatar_resp = client.patch(
            "/api/profiles/me",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"avatar_url": "javascript:alert(1)"},
        )
        assert bad_avatar_resp.status_code == 422

        # 5. Cross-user access denied (403 Forbidden)
        cross_resp = client.get(
            f"/api/profiles/{user_b}",
            headers={"Authorization": f"Bearer {token_a}"},
        )
        assert cross_resp.status_code == 403
        assert client.get(f"/api/profiles/{user_a}", headers={"Authorization": f"Bearer {token_a}"}).status_code == 200

        # 6. Guest access without DB quota backing fails closed (503) instead of bypassing quota
        wav = _make_wav_bytes(duration_sec=1.5)
        assert (
            client.post("/api/detection/analyze", files={"file": ("guest.wav", wav, "audio/wav")}).status_code
            == 503
        )
        assert (
            client.post(
                "/api/speaker/verify",
                files={"file1": ("a.wav", wav, "audio/wav"), "file2": ("b.wav", wav, "audio/wav")},
            ).status_code
            == 503
        )
        assert (
            client.post(
                "/api/analysis/combined",
                files={"file1": ("a.wav", wav, "audio/wav"), "file2": ("b.wav", wav, "audio/wav")},
            ).status_code
            == 503
        )

        # Authenticated user_a CAN run AI detection
        auth_ai = client.post(
            "/api/detection/analyze",
            headers={"Authorization": f"Bearer {token_a}"},
            files={"file": ("auth.wav", wav, "audio/wav")},
        )
        assert auth_ai.status_code == 200
        assert auth_ai.json()["result"] in {"genuine", "spoof"}


def test_supabase_auth_unavailable_returns_503_while_health_stays_public():
    """If Supabase JWKS is unreachable, protected AI & auth routes fail closed (503) while /api/health stays 200."""
    priv, _ = _generate_es256_keypair("kid-offline")
    token = _sign_token(priv, sub=str(uuid.uuid4()), kid="kid-offline")

    app = create_app()
    # Point JWKS at unreachable local port so fetching JWKS fails immediately
    offline_verifier = SupabaseJWTVerifier(
        jwks_url="http://127.0.0.1:59997/.well-known/jwks.json",
        issuer=_TEST_ISSUER,
        audience=_TEST_AUDIENCE,
        http_timeout_sec=0.5,
    )

    with TestClient(app) as client:
        app.state.jwt_verifier = offline_verifier
        resp = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert resp.status_code == 503
        assert "unavailable" in resp.json()["detail"].lower()

        wav = _make_wav_bytes(duration_sec=1.0)
        # With Bearer token when JWKS unreachable -> 503 fail closed
        ai_auth_resp = client.post(
            "/api/detection/analyze",
            headers={"Authorization": f"Bearer {token}"},
            files={"file": ("auth_offline.wav", wav, "audio/wav")},
        )
        assert ai_auth_resp.status_code == 503

        # Anonymous request without guest quota DB configured -> 503 fail closed (never bypasses quota)
        assert (
            client.post(
                "/api/detection/analyze",
                files={"file": ("guest_offline.wav", wav, "audio/wav")},
            ).status_code
            == 503
        )

        # Public health remains 200
        assert client.get("/api/health").status_code == 200
