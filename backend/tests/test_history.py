"""Phase 11 tests for opt-in history saving, HMAC receipt verification, and ownership isolation."""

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

from app.auth.receipts import sign_analysis_receipt, verify_analysis_receipt
from app.auth.supabase_jwt import SupabaseJWTVerifier
from app.database.models import AnalysisHistory
from app.main import create_app

_TEST_ISSUER = "https://example-project.supabase.co/auth/v1"
_TEST_JWKS_URL = f"{_TEST_ISSUER}/.well-known/jwks.json"
_TEST_AUDIENCE = "authenticated"


def _make_keypair():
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
    jwk_dict = jose_jwk.construct(pub_pem, algorithm="ES256").to_dict()
    jwk_dict["kid"] = "hist-kid-1"
    jwk_dict["use"] = "sig"
    jwk_dict["alg"] = "ES256"
    return priv_pem, jwk_dict


def _make_token(priv_pem: bytes, user_id: uuid.UUID, email: str) -> str:
    now = int(time.time())
    return jwt.encode(
        {
            "sub": str(user_id),
            "email": email,
            "role": "authenticated",
            "iss": _TEST_ISSUER,
            "aud": _TEST_AUDIENCE,
            "iat": now,
            "exp": now + 3600,
        },
        priv_pem,
        algorithm="ES256",
        headers={"kid": "hist-kid-1"},
    )


def _make_wav_bytes(freq: float = 220.0, duration_sec: float = 1.0) -> bytes:
    t = np.linspace(0, duration_sec, int(16000 * duration_sec), endpoint=False, dtype=np.float32)
    wave = 0.25 * np.sin(2.0 * np.pi * freq * t)
    buf = io.BytesIO()
    sf.write(buf, wave, 16000, subtype="PCM_16", format="WAV")
    return buf.getvalue()


class _InMemoryHistoryDbManager:
    """In-memory scoped store simulating PostgreSQL RLS + `user_id` repository enforcement."""

    is_configured = True

    def __init__(self) -> None:
        self.rows: list[SimpleNamespace] = []

    def startup_check(self):
        return {"configured": True, "status": "ok"}

    def dispose(self):
        pass

    async def check_health_async(self, *, verify_tables: bool = False):
        return {"configured": True, "status": "ok", "tables_present": {"profiles": True, "analysis_history": True}}

    async def run_in_user_session(self, user_id: uuid.UUID, fn):
        rows = self.rows

        # Patch AnalysisHistoryRepository / SQLAlchemy session queries transparently for offline unit testing
        import app.routes.history as history_route_mod

        orig_create = history_route_mod.AnalysisHistoryRepository.create_record
        orig_list = history_route_mod.AnalysisHistoryRepository.list_by_user
        orig_get = history_route_mod.AnalysisHistoryRepository.get_by_id_for_user
        orig_del = history_route_mod.AnalysisHistoryRepository.delete_for_user

        def _fake_create(
            session,
            *,
            user_id,
            analysis_type,
            analysis_result,
            risk_assessment=None,
            audio_metadata=None,
            raw_scores=None,
            model_versions=None,
            processing_time_ms,
            detailed_result=None,
            dedup_hash=None,
        ):
            for existing in rows:
                if (
                    dedup_hash
                    and existing.user_id == user_id
                    and existing.analysis_type == analysis_type
                    and existing.dedup_hash == dedup_hash
                ):
                    return existing, False
            rec = SimpleNamespace(
                id=uuid.uuid4(),
                user_id=user_id,
                analysis_type=analysis_type,
                analysis_result=analysis_result,
                risk_assessment=risk_assessment,
                audio_metadata=dict(audio_metadata or {}),
                raw_scores=dict(raw_scores or {}),
                model_versions=dict(model_versions or {}),
                processing_time_ms=float(processing_time_ms),
                detailed_result=dict(detailed_result or {}),
                dedup_hash=dedup_hash,
                created_at=datetime.now(timezone.utc),
            )
            rows.append(rec)
            return rec, True

        def _fake_list(session, *, user_id, analysis_type=None, limit=20, offset=0):
            filtered = [r for r in rows if r.user_id == user_id]
            if analysis_type:
                filtered = [r for r in filtered if r.analysis_type == analysis_type]
            filtered.sort(key=lambda r: r.created_at, reverse=True)
            return filtered[offset : offset + limit]

        def _fake_get(session, *, record_id, user_id):
            for r in rows:
                if r.id == record_id and r.user_id == user_id:
                    return r
            return None

        def _fake_del(session, *, record_id, user_id):
            for idx, r in enumerate(rows):
                if r.id == record_id and r.user_id == user_id:
                    rows.pop(idx)
                    return True
            return False

        class _FakeSession:
            def execute(self, stmt):
                user_rows = [(r.analysis_type, r.analysis_result) for r in rows if r.user_id == user_id]

                class _Res:
                    def all(self_inner):
                        return user_rows

                return _Res()

        history_route_mod.AnalysisHistoryRepository.create_record = staticmethod(_fake_create)
        history_route_mod.AnalysisHistoryRepository.list_by_user = staticmethod(_fake_list)
        history_route_mod.AnalysisHistoryRepository.get_by_id_for_user = staticmethod(_fake_get)
        history_route_mod.AnalysisHistoryRepository.delete_for_user = staticmethod(_fake_del)
        try:
            return fn(_FakeSession())
        finally:
            history_route_mod.AnalysisHistoryRepository.create_record = orig_create
            history_route_mod.AnalysisHistoryRepository.list_by_user = orig_list
            history_route_mod.AnalysisHistoryRepository.get_by_id_for_user = orig_get
            history_route_mod.AnalysisHistoryRepository.delete_for_user = orig_del

    async def run_in_session(self, fn):
        return await self.run_in_user_session(uuid.uuid4(), fn)


def test_receipt_tampering_rejected():
    """Tampered or invalid receipt tokens cannot verify."""
    sample_payload = {
        "result": "spoof",
        "raw_score": -3.1,
        "spoof_logit": 2.9,
        "logit_margin": -6.0,
        "processing_time_ms": 120.0,
        "score_interpretation": "raw logits",
        "limitations": "limits",
        "audio_metadata": {"filename": "probe.wav", "source_format": "wav", "duration_sec": 1.0},
        "model": {"name": "AASIST", "version": "ASVspoof2019-LA", "device": "cpu"},
    }
    token = sign_analysis_receipt("detection", sample_payload)
    verified = verify_analysis_receipt(token)
    assert verified["analysis_type"] == "detection"
    assert verified["analysis_result"] == "spoof"

    # Tamper payload section
    parts = token.split(".")
    tampered = f"{parts[0]}.{parts[1][:-2]}aa.{parts[2]}"
    try:
        verify_analysis_receipt(tampered)
        raise AssertionError("Expected ValueError for tampered receipt")
    except ValueError:
        pass


def test_history_api_opt_in_save_rls_isolation_guest_protection(monkeypatch):
    """Guests cannot save history; authenticated users save only server-signed results and cannot access others' records."""
    priv, jwk_dict = _make_keypair()
    user_a = uuid.uuid4()
    user_b = uuid.uuid4()
    token_a = _make_token(priv, user_a, "alice@example.com")
    token_b = _make_token(priv, user_b, "bob@example.com")

    app = create_app()
    fake_db = _InMemoryHistoryDbManager()
    verifier = SupabaseJWTVerifier(jwks_url=_TEST_JWKS_URL, issuer=_TEST_ISSUER, audience=_TEST_AUDIENCE)
    monkeypatch.setattr(verifier, "_fetch_jwks_keys", lambda force_refresh=False: [jwk_dict])

    with TestClient(app) as client:
        app.state.db_manager = fake_db
        app.state.jwt_verifier = verifier

        wav = _make_wav_bytes()

        # 1. Guest AI inference without guest_trials DB fails closed (503); history stays strictly 401
        from app.database.connection import DatabaseManager

        app.state.db_manager = DatabaseManager(database_url="")
        assert (
            client.post(
                "/api/detection/analyze",
                files={"file": ("guest_clip.wav", wav, "audio/wav")},
            ).status_code
            == 503
        )
        app.state.db_manager = fake_db
        assert client.get("/api/history").status_code == 401
        assert client.get("/api/history/dashboard").status_code == 401

        # 2. Authenticated User A runs AASIST detection -> gets real prediction + user-bound receipt_token
        det_resp = client.post(
            "/api/detection/analyze",
            headers={"Authorization": f"Bearer {token_a}"},
            files={"file": ("auth_clip.wav", wav, "audio/wav")},
        )
        assert det_resp.status_code == 200
        det_body = det_resp.json()
        assert det_body["receipt_token"]
        assert fake_db.rows == []  # Never auto-saved without explicit opt-in

        # 2b. Unauthenticated / cross-user receipt save rejected
        assert client.post("/api/history", json={"receipt_token": det_body["receipt_token"]}).status_code == 401
        assert (
            client.post(
                "/api/history",
                headers={"Authorization": f"Bearer {token_b}"},
                json={"receipt_token": det_body["receipt_token"]},
            ).status_code
            == 400
        )

        # 3. Authenticated User A cannot pass raw fabricated scores directly (forged receipt -> 400)
        bad_save = client.post(
            "/api/history",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"receipt_token": "invalid.forged.token-payload-value"},
        )
        assert bad_save.status_code == 400

        # 4. Authenticated User A explicitly opts into saving genuine backend result (audio/embeddings stripped)
        save_resp = client.post(
            "/api/history",
            headers={"Authorization": f"Bearer {token_a}"},
            json={
                "receipt_token": det_body["receipt_token"],
                "measured_acoustics": {
                    "rms": 0.17,
                    "estimated_f0_hz": 220.0,
                    "audio_bytes": "SHOULD_BE_STRIPPED",
                    "embedding": [0.1, 0.2],
                },
            },
        )
        assert save_resp.status_code == 201
        saved = save_resp.json()
        assert saved["created"] is True
        item_id = saved["item"]["id"]
        assert saved["item"]["user_id"] == str(user_a)
        assert saved["item"]["detailed_result"]["visualization_stored"] is False
        acoustics = saved["item"]["detailed_result"]["measured_acoustics"]
        assert acoustics["rms"] == 0.17
        assert "audio_bytes" not in acoustics
        assert "embedding" not in acoustics

        # 5. Deduplication check: re-saving same receipt returns created=False without duplicating row
        dup_resp = client.post(
            "/api/history",
            headers={"Authorization": f"Bearer {token_a}"},
            json={"receipt_token": det_body["receipt_token"]},
        )
        assert dup_resp.status_code == 201
        assert dup_resp.json()["created"] is False
        assert len(fake_db.rows) == 1

        # 6. User A sees their record + real DB counts on list & dashboard; User B sees zero records & gets 404 on direct ID
        list_a = client.get("/api/history", headers={"Authorization": f"Bearer {token_a}"})
        assert list_a.status_code == 200
        assert list_a.json()["total_saved"] == 1
        assert len(list_a.json()["items"]) == 1

        dash_a = client.get("/api/history/dashboard", headers={"Authorization": f"Bearer {token_a}"})
        assert dash_a.status_code == 200
        assert dash_a.json()["total_saved"] == 1
        assert len(dash_a.json()["items"]) == 1

        list_b = client.get("/api/history", headers={"Authorization": f"Bearer {token_b}"})
        assert list_b.status_code == 200
        assert list_b.json()["total_saved"] == 0
        assert list_b.json()["items"] == []

        assert client.get(f"/api/history/{item_id}", headers={"Authorization": f"Bearer {token_b}"}).status_code == 404
        assert client.delete(f"/api/history/{item_id}", headers={"Authorization": f"Bearer {token_b}"}).status_code == 404
        assert len(fake_db.rows) == 1

        # 7. User A can view & delete own record
        assert client.get(f"/api/history/{item_id}", headers={"Authorization": f"Bearer {token_a}"}).status_code == 200
        assert client.delete(f"/api/history/{item_id}", headers={"Authorization": f"Bearer {token_a}"}).status_code == 200
        assert fake_db.rows == []


def test_history_unavailable_when_db_down_without_blocking_ai(monkeypatch):
    """When DB is unavailable, /api/history returns 503 cleanly while AI endpoints stay 200."""
    priv, jwk_dict = _make_keypair()
    tok = _make_token(priv, uuid.uuid4(), "u@example.com")

    app = create_app()
    verifier = SupabaseJWTVerifier(jwks_url=_TEST_JWKS_URL, issuer=_TEST_ISSUER, audience=_TEST_AUDIENCE)
    monkeypatch.setattr(verifier, "_fetch_jwks_keys", lambda force_refresh=False: [jwk_dict])

    class _DownDb:
        is_configured = False

        def startup_check(self):
            return {"configured": False, "status": "unconfigured"}

        def dispose(self):
            pass

    with TestClient(app) as client:
        app.state.db_manager = _DownDb()
        app.state.jwt_verifier = verifier

        assert client.get("/api/history", headers={"Authorization": f"Bearer {tok}"}).status_code == 503
        assert client.get("/api/history/dashboard", headers={"Authorization": f"Bearer {tok}"}).status_code == 503
        ai = client.post(
            "/api/detection/analyze",
            headers={"Authorization": f"Bearer {tok}"},
            files={"file": ("auth.wav", _make_wav_bytes(), "audio/wav")},
        )
        assert ai.status_code == 200
