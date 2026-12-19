"""Phase 9 tests for PostgreSQL configuration, pooling resilience, schema, and repositories."""

from __future__ import annotations

import uuid
from pathlib import Path
from unittest.mock import MagicMock

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient
from sqlalchemy import QueuePool, text
from sqlalchemy.exc import OperationalError

from app.config import normalize_sqlalchemy_database_url, settings
from app.database.connection import DatabaseManager, mask_database_url, sanitize_db_error
from app.database.models import (
    AnalysisFeedback,
    AnalysisHistory,
    Base,
    Profile,
    ReportRecord,
    UserActivity,
    UserPreferences,
)
from app.database.repositories.analysis_history import (
    AnalysisHistoryRepository,
    compute_analysis_dedup_hash,
    sanitize_jsonb_payload,
)
from app.database.repositories.profiles import ProfileRepository
from app.main import create_app
from tests.auth_test_helper import install_test_jwt_auth


def _make_wav_bytes(duration_sec: float = 1.0, sr: int = 16000) -> bytes:
    import io

    t = np.linspace(0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    wave = 0.25 * np.sin(2.0 * np.pi * 220.0 * t)
    buf = io.BytesIO()
    sf.write(buf, wave, sr, subtype="PCM_16", format="WAV")
    return buf.getvalue()


def test_database_url_normalization_and_secret_masking():
    """Supabase DSNs normalize to psycopg + sslmode=require and never leak secrets."""
    raw = "postgresql://postgres.projref:My$ecret%40Pass@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres"
    normalized = normalize_sqlalchemy_database_url(raw)
    assert normalized.startswith("postgresql+psycopg://")
    assert "sslmode=require" in normalized

    masked = mask_database_url(normalized)
    assert "My$ecret%40Pass" not in masked
    assert "***@" in masked
    assert "aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres" in masked

    local_url = normalize_sqlalchemy_database_url("postgresql://postgres:secret@127.0.0.1:5432/vg")
    assert local_url == "postgresql+psycopg://postgres:secret@127.0.0.1:5432/vg"
    assert "secret" not in mask_database_url(local_url)


def test_database_manager_pool_configuration_and_unconfigured_state():
    """DatabaseManager enforces QueuePool bounds and reports unconfigured cleanly."""
    unconfigured = DatabaseManager(database_url="")
    health = unconfigured.check_health(verify_tables=True)
    assert health["configured"] is False
    assert health["status"] == "unconfigured"
    assert health["error"] is None

    configured = DatabaseManager(
        database_url="postgresql://postgres.ref:pw@aws-1-ap-southeast-1.pooler.supabase.com:5432/postgres",
        pool_size=3,
        max_overflow=2,
        pool_timeout=8,
        pool_recycle=1800,
        connect_timeout=5,
    )
    try:
        engine = configured.engine
        assert isinstance(engine.pool, QueuePool)
        assert engine.pool.size() == 3
        assert engine.pool._max_overflow == 2
        assert engine.pool._timeout == 8
    finally:
        configured.dispose()


def test_database_invalid_credentials_unavailable_and_timeout_sanitized(monkeypatch):
    """Auth failure, unreachable host, and timeouts degrade cleanly without credential leaks."""
    secret_pw = "SuperSecret_Pass_123"
    mgr = DatabaseManager(
        database_url=f"postgresql://postgres.demo:{secret_pw}@127.0.0.1:59998/postgres"
    )

    try:
        # 1. Invalid credentials simulation
        mock_engine = MagicMock()
        mock_engine.connect.side_effect = OperationalError(
            "SELECT 1", {}, Exception(f"password authentication failed for user with {secret_pw}")
        )
        mgr._engine = mock_engine
        auth_health = mgr.check_health(verify_tables=True)
        assert auth_health["status"] == "unavailable"
        assert "authentication failed" in auth_health["error"].lower()
        assert secret_pw not in auth_health["error"]

        # 2. Connection timeout simulation
        mock_engine.connect.side_effect = OperationalError(
            "SELECT 1", {}, TimeoutError("timeout expired")
        )
        timeout_health = mgr.check_health()
        assert timeout_health["status"] == "unavailable"
        assert "timed out" in timeout_health["error"].lower()
        assert secret_pw not in timeout_health["error"]

        # 3. Direct unreachable error sanitization check
        sanitized = sanitize_db_error(
            Exception(f"failed to connect: postgresql://postgres:{secret_pw}@db.example.com:5432/postgres")
        )
        assert secret_pw not in sanitized
    finally:
        mgr._engine = None
        mgr.dispose()


def test_ai_endpoints_remain_operational_when_database_unavailable(monkeypatch):
    """AASIST endpoint returns 200 and /api/health remains 200 even if PostgreSQL is unreachable."""
    monkeypatch.setattr(
        settings,
        "DATABASE_URL",
        "postgresql://postgres:VerySecretPassword@127.0.0.1:59999/postgres",
    )
    monkeypatch.setattr(settings, "DB_CONNECT_TIMEOUT", 1)
    monkeypatch.setattr(settings, "DB_REQUIRED", False)

    wav_bytes = _make_wav_bytes(duration_sec=1.0)
    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)

        # App health stays 200 ok while reporting DB unavailable
        health_resp = client.get("/api/health")
        assert health_resp.status_code == 200
        health_body = health_resp.json()
        assert health_body["status"] == "ok"
        assert health_body["database"]["configured"] is True
        assert health_body["database"]["status"] == "unavailable"

        # DB health endpoint returns 503 with zero secret leakage
        db_resp = client.get("/api/health/db")
        assert db_resp.status_code == 503
        db_body = db_resp.json()
        assert db_body["status"] == "unavailable"
        assert "VerySecretPassword" not in db_resp.text

        # Authenticated AASIST inference continues working unaffected when DB is down
        ai_resp = client.post(
            "/api/detection/analyze",
            headers={"Authorization": f"Bearer {token}"},
            files={"file": ("probe.wav", wav_bytes, "audio/wav")},
        )
        assert ai_resp.status_code == 200
        assert ai_resp.json()["result"] in {"genuine", "spoof"}

        # Guest AI inference fails closed (503) when DB quota is down; private endpoints require auth (401)
        assert client.post("/api/detection/analyze", files={"file": ("g.wav", wav_bytes, "audio/wav")}).status_code == 503
        assert client.get("/api/history").status_code == 401
        assert client.get("/api/history/dashboard").status_code == 401
        assert client.get("/api/profiles").status_code == 404
        assert client.get("/api/profiles/me").status_code == 401


def test_schema_constraints_indexes_and_rls_migration_contract():
    """ORM metadata and SQL migration enforce schema, checks, indexes, and strict RLS."""
    profile_cols = set(Profile.__table__.columns.keys())
    assert profile_cols == {"id", "full_name", "avatar_url", "created_at", "updated_at"}
    assert "password" not in profile_cols

    history_cols = set(AnalysisHistory.__table__.columns.keys())
    assert {
        "id",
        "user_id",
        "analysis_type",
        "analysis_category",
        "title",
        "parent_analysis_id",
        "has_report",
        "analysis_result",
        "risk_assessment",
        "audio_metadata",
        "raw_scores",
        "model_versions",
        "processing_time_ms",
        "detailed_result",
        "dedup_hash",
        "created_at",
    }.issubset(history_cols)
    assert {"reports", "analysis_feedback", "user_preferences", "user_activity"}.issubset(
        set(Base.metadata.tables.keys())
    )
    assert ReportRecord.__table__.name == "reports"
    assert AnalysisFeedback.__table__.name == "analysis_feedback"
    assert UserPreferences.__table__.name == "user_preferences"
    assert UserActivity.__table__.name == "user_activity"

    constraint_names = {c.name for c in AnalysisHistory.__table__.constraints if c.name}
    assert {
        "ck_analysis_history_type",
        "ck_analysis_history_category",
        "ck_analysis_history_risk",
        "ck_analysis_history_proc_time_nonneg",
    }.issubset(constraint_names)

    index_names = {ix.name for ix in AnalysisHistory.__table__.indexes}
    assert {
        "ix_analysis_history_user_created_at",
        "ix_analysis_history_user_type_created_at",
        "ix_analysis_history_user_category_created_at",
        "uq_analysis_history_user_type_dedup",
    }.issubset(index_names)

    sql_path = Path(__file__).resolve().parents[1] / "migrations" / "sql" / "001_initial_voiceguard_schema.sql"
    sql_text = sql_path.read_text(encoding="utf-8")
    assert "ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;" in sql_text
    assert "ALTER TABLE public.analysis_history ENABLE ROW LEVEL SECURITY;" in sql_text
    assert "REVOKE ALL ON public.profiles FROM PUBLIC, anon;" in sql_text
    assert "REVOKE ALL ON public.analysis_history FROM PUBLIC, anon;" in sql_text
    assert "GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;" in sql_text
    assert "GRANT SELECT, INSERT, DELETE ON public.analysis_history TO authenticated;" in sql_text
    assert "profiles_select_own" in sql_text
    assert "analysis_history_select_own" in sql_text
    assert "analysis_history_delete_own" in sql_text

    sql_002 = (
        Path(__file__).resolve().parents[1] / "migrations" / "sql" / "002_revoke_direct_history_insert.sql"
    ).read_text(encoding="utf-8")
    assert "DROP POLICY IF EXISTS analysis_history_insert_own ON public.analysis_history;" in sql_002
    assert "REVOKE INSERT ON public.analysis_history FROM authenticated;" in sql_002

    sql_003 = (
        Path(__file__).resolve().parents[1] / "migrations" / "sql" / "003_phase13d_workspace_schema.sql"
    ).read_text(encoding="utf-8")
    assert "CREATE TABLE IF NOT EXISTS public.reports" in sql_003
    assert "CREATE TABLE IF NOT EXISTS public.analysis_feedback" in sql_003
    assert "CREATE TABLE IF NOT EXISTS public.user_preferences" in sql_003
    assert "CREATE TABLE IF NOT EXISTS public.user_activity" in sql_003
    assert "REVOKE INSERT ON public.reports FROM authenticated;" in sql_003


def test_repository_sanitization_dedup_hash_and_user_scoping():
    """Repositories strip forbidden audio/embedding fields and scope every query by user_id."""
    user_a = uuid.uuid4()
    user_b = uuid.uuid4()
    rec_id = uuid.uuid4()

    dirty = {
        "filename": "clip.wav",
        "duration_sec": 3.5,
        "audio_bytes": "BASE64...",
        "embedding": [0.1, 0.2, 0.3],
        "nested": {"speaker_embedding": [1.0], "sample_rate": 16000},
    }
    cleaned = sanitize_jsonb_payload(dirty)
    assert cleaned == {
        "filename": "clip.wav",
        "duration_sec": 3.5,
        "nested": {"sample_rate": 16000},
    }

    h1 = compute_analysis_dedup_hash(
        user_id=user_a,
        analysis_type="detection",
        analysis_result="genuine",
        audio_metadata={"filename": "a.wav"},
        raw_scores={"raw_score": 2.1},
    )
    h2 = compute_analysis_dedup_hash(
        user_id=user_b,
        analysis_type="detection",
        analysis_result="genuine",
        audio_metadata={"filename": "a.wav"},
        raw_scores={"raw_score": 2.1},
    )
    assert len(h1) == 64
    assert h1 != h2

    # Verify repository methods filter strictly by user_id
    captured_queries: list[str] = []

    class _RecordingResult:
        def scalar_one_or_none(self):
            return None

        def scalars(self):
            class _S:
                def all(self):
                    return []

            return _S()

    class _RecordingSession:
        def execute(self, stmt):
            captured_queries.append(str(stmt))
            return _RecordingResult()

        def add(self, obj):
            pass

        def flush(self):
            pass

        def delete(self, obj):
            pass

    sess = _RecordingSession()
    assert ProfileRepository.get_by_id(sess, user_a) is None
    assert AnalysisHistoryRepository.list_by_user(sess, user_id=user_a, analysis_type="combined") == []
    assert AnalysisHistoryRepository.get_by_id_for_user(sess, record_id=rec_id, user_id=user_a) is None
    assert AnalysisHistoryRepository.delete_for_user(sess, record_id=rec_id, user_id=user_a) is False

    assert any("profiles.id =" in q for q in captured_queries)
    assert any("analysis_history.user_id =" in q for q in captured_queries)
    assert any("analysis_history.id = :id_1 AND analysis_history.user_id =" in q for q in captured_queries)
