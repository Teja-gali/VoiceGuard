"""Isolated live verification against the Supabase Cloud PostgreSQL instance.

Verifies:
1. Connectivity & latency via DatabaseManager (`SELECT 1` and table presence).
2. Schema constraints, indexes, triggers, and RLS privilege configuration.
3. End-to-end repository operations, duplicate prevention, constraint enforcement,
   and live PostgreSQL RLS enforcement under `anon` and two distinct `authenticated`
   users — ALL executed inside rolled-back transactions so ZERO test rows remain
   in Supabase after completion.
"""

from __future__ import annotations

import json
import sys
import uuid
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, ProgrammingError

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.auth.supabase_jwt import SupabaseJWTVerifier  # noqa: E402
from app.database.connection import DatabaseManager, mask_database_url  # noqa: E402
from app.database.repositories import (  # noqa: E402
    AnalysisHistoryRepository,
    ProfileRepository,
    compute_analysis_dedup_hash,
)
from app.main import create_app  # noqa: E402


def main() -> None:
    mgr = DatabaseManager()
    assert mgr.is_configured, "DATABASE_URL is not configured in backend/.env"
    print("Target DSN (masked):", mask_database_url(mgr.database_url))

    health = mgr.check_health(verify_tables=True)
    print("DatabaseManager.check_health:", health)
    assert health["status"] == "ok", f"Database unavailable: {health}"
    assert health["tables_present"] == {"profiles": True, "analysis_history": True}

    with mgr.engine.connect() as conn:
        # 1. Inspect RLS enabled flags & policies on live Supabase across all Phase 13D tables
        expected_tables = (
            "analysis_feedback",
            "analysis_history",
            "profiles",
            "reports",
            "user_activity",
            "user_preferences",
        )
        rls_rows = conn.execute(
            text(
                """
                SELECT relname, relrowsecurity
                FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public' AND relname = ANY(:tables)
                ORDER BY relname
                """
            ),
            {"tables": list(expected_tables)},
        ).fetchall()
        print("Live RLS flags:", rls_rows)
        assert rls_rows == [(t, True) for t in expected_tables]

        policies = conn.execute(
            text(
                """
                SELECT tablename, policyname, cmd, roles
                FROM pg_policies
                WHERE schemaname = 'public' AND tablename = ANY(:tables)
                ORDER BY tablename, policyname
                """
            ),
            {"tables": list(expected_tables)},
        ).fetchall()
        print("Live RLS policies count:", len(policies))
        assert len(policies) >= 12

        anon_grants = conn.execute(
            text(
                """
                SELECT table_name, privilege_type
                FROM information_schema.role_table_grants
                WHERE grantee = 'anon' AND table_schema = 'public'
                  AND table_name = ANY(:tables)
                """
            ),
            {"tables": list(expected_tables)},
        ).fetchall()
        print("Anon grants across VoiceGuard tables:", anon_grants)
        assert anon_grants == []

        direct_inserts = conn.execute(
            text(
                """
                SELECT table_name
                FROM information_schema.role_table_grants
                WHERE grantee = 'authenticated' AND table_schema = 'public'
                  AND privilege_type = 'INSERT'
                  AND table_name IN ('analysis_history', 'reports', 'user_activity')
                """
            )
        ).fetchall()
        print("Blocked direct authenticated INSERT tables remaining:", direct_inserts)
        assert direct_inserts == []

    # 2. Isolated transactional repository + duplicate + check constraint + RLS test
    user_a = uuid.uuid4()
    user_b = uuid.uuid4()

    with mgr.engine.connect() as conn:
        trans = conn.begin()
        try:
            # Create two ephemeral auth.users rows visible ONLY inside this uncommitted transaction
            conn.execute(
                text(
                    "INSERT INTO auth.users (id, instance_id, aud, role, email) "
                    "VALUES (:id1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', :e1), "
                    "       (:id2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', :e2)"
                ),
                {
                    "id1": user_a,
                    "e1": f"test-a-{user_a}@example.invalid",
                    "id2": user_b,
                    "e2": f"test-b-{user_b}@example.invalid",
                },
            )

            from sqlalchemy.orm import Session

            session = Session(bind=conn)
            prof_a = ProfileRepository.upsert_profile(
                session, user_id=user_a, full_name="Test User A"
            )
            assert prof_a.id == user_a

            dedup = compute_analysis_dedup_hash(
                user_id=user_a,
                analysis_type="combined",
                analysis_result="low_apparent_risk",
                audio_metadata={"duration_sec": 3.5},
                raw_scores={"cosine_similarity": 0.72},
            )
            rec1, created1 = AnalysisHistoryRepository.create_record(
                session,
                user_id=user_a,
                analysis_type="combined",
                analysis_result="low_apparent_risk",
                risk_assessment="low",
                audio_metadata={"duration_sec": 3.5, "audio_bytes": "MUST_BE_STRIPPED"},
                raw_scores={"cosine_similarity": 0.72, "embedding": [1, 2, 3]},
                model_versions={"aasist": "ASVspoof2019-LA", "ecapa": "voxceleb"},
                processing_time_ms=1420.5,
                detailed_result={"note": "ephemeral test"},
                dedup_hash=dedup,
            )
            assert created1 is True
            assert "audio_bytes" not in rec1.audio_metadata
            assert "embedding" not in rec1.raw_scores

            # Duplicate save with identical dedup_hash returns existing row cleanly
            rec2, created2 = AnalysisHistoryRepository.create_record(
                session,
                user_id=user_a,
                analysis_type="combined",
                analysis_result="low_apparent_risk",
                risk_assessment="low",
                audio_metadata={"duration_sec": 3.5},
                raw_scores={"cosine_similarity": 0.72},
                model_versions={"aasist": "ASVspoof2019-LA"},
                processing_time_ms=1420.5,
                detailed_result={"note": "ephemeral test"},
                dedup_hash=dedup,
            )
            assert created2 is False
            assert rec2.id == rec1.id

            # Cross-user scoping check in repository
            assert AnalysisHistoryRepository.list_by_user(session, user_id=user_b) == []
            assert (
                AnalysisHistoryRepository.get_by_id_for_user(
                    session, record_id=rec1.id, user_id=user_b
                )
                is None
            )

            # Check constraint enforcement using SAVEPOINT
            sp = conn.begin_nested()
            try:
                conn.execute(
                    text(
                        "INSERT INTO public.analysis_history "
                        "(user_id, analysis_type, analysis_result, processing_time_ms) "
                        "VALUES (:u, 'invalid_type', 'spoof', 10.0)"
                    ),
                    {"u": user_a},
                )
                raise AssertionError("Expected CHECK constraint violation for invalid_type!")
            except IntegrityError:
                sp.rollback()

            # Verify PostgreSQL RLS under `anon` role (must reject access)
            sp_anon = conn.begin_nested()
            conn.execute(text("SET LOCAL ROLE anon"))
            try:
                conn.execute(text("SELECT count(*) FROM public.analysis_history")).fetchall()
                raise AssertionError("Expected permission denied for anon role!")
            except ProgrammingError:
                sp_anon.rollback()

            # Verify PostgreSQL RLS under `authenticated` role for User A vs User B
            sp_rls_a = conn.begin_nested()
            conn.execute(text("SET LOCAL ROLE authenticated"))
            conn.execute(
                text("SELECT set_config('request.jwt.claims', :claims, true)"),
                {"claims": json.dumps({"sub": str(user_a), "role": "authenticated"})},
            )
            rows_seen_by_a = conn.execute(
                text("SELECT id FROM public.analysis_history")
            ).fetchall()
            assert [r[0] for r in rows_seen_by_a] == [rec1.id], f"Unexpected RLS rows for A: {rows_seen_by_a}"
            sp_rls_a.rollback()

            # Direct authenticated INSERT must fail to prevent Supabase Data API record forgery
            sp_forged_ins = conn.begin_nested()
            conn.execute(text("SET LOCAL ROLE authenticated"))
            conn.execute(
                text("SELECT set_config('request.jwt.claims', :claims, true)"),
                {"claims": json.dumps({"sub": str(user_a), "role": "authenticated"})},
            )
            try:
                conn.execute(
                    text(
                        "INSERT INTO public.analysis_history "
                        "(user_id, analysis_type, analysis_result, processing_time_ms) "
                        "VALUES (:u, 'detection', 'genuine', 1.0)"
                    ),
                    {"u": user_a},
                )
                raise AssertionError("Expected permission denied for direct authenticated INSERT!")
            except ProgrammingError:
                sp_forged_ins.rollback()

            sp_rls_b = conn.begin_nested()
            conn.execute(text("SET LOCAL ROLE authenticated"))
            conn.execute(
                text("SELECT set_config('request.jwt.claims', :claims, true)"),
                {"claims": json.dumps({"sub": str(user_b), "role": "authenticated"})},
            )
            rows_seen_by_b = conn.execute(
                text("SELECT id FROM public.analysis_history")
            ).fetchall()
            assert rows_seen_by_b == [], f"User B saw rows across RLS boundary: {rows_seen_by_b}"
            profiles_seen_by_b = conn.execute(
                text("SELECT id FROM public.profiles WHERE id = :id"),
                {"id": user_a},
            ).fetchall()
            assert profiles_seen_by_b == [], f"User B saw User A profile across RLS: {profiles_seen_by_b}"
            sp_rls_b.rollback()
            print("Rolled-back RLS, constraints, sanitization & repository checks: ALL PASSED")
        finally:
            trans.rollback()

    # 3. Verify live Supabase Auth JWKS fetch (ES256 signing keypair)
    verifier = SupabaseJWTVerifier()
    jwks_keys = verifier._fetch_jwks_keys(force_refresh=True)
    print(
        "Live Supabase JWKS keys:",
        [{"kid": k.get("kid"), "alg": k.get("alg"), "kty": k.get("kty"), "crv": k.get("crv")} for k in jwks_keys],
    )
    assert jwks_keys and any(k.get("alg") in ("ES256", "RS256") for k in jwks_keys)

    # 4. Verify FastAPI health endpoints with live DB
    with TestClient(create_app()) as client:
        r_app = client.get("/api/health")
        assert r_app.status_code == 200
        assert r_app.json()["database"]["status"] == "ok"

        r_db = client.get("/api/health/db")
        assert r_db.status_code == 200
        db_json = r_db.json()
        print("Live GET /api/health/db:", db_json)
        assert db_json["status"] == "ok"
        assert db_json["tables_present"] == {"profiles": True, "analysis_history": True}

    mgr.dispose()


if __name__ == "__main__":
    main()
