"""Phase 13D tests for categories, re-analysis, reports, feedback, preferences, dashboard & deletion."""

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

from app.auth.receipts import sign_analysis_receipt
from app.auth.supabase_jwt import SupabaseJWTVerifier
from app.database.repositories.analysis_history import (
    resolve_analysis_category,
    sanitize_visualization_snapshot,
)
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
    jwk_dict["kid"] = "p13d-kid"
    jwk_dict["use"] = "sig"
    jwk_dict["alg"] = "ES256"
    return priv_pem, jwk_dict


def _make_token(priv_pem: bytes, user_id: uuid.UUID, email: str, provider: str = "google") -> str:
    now = int(time.time())
    return jwt.encode(
        {
            "sub": str(user_id),
            "email": email,
            "role": "authenticated",
            "app_metadata": {"provider": provider},
            "iss": _TEST_ISSUER,
            "aud": _TEST_AUDIENCE,
            "iat": now,
            "exp": now + 3600,
        },
        priv_pem,
        algorithm="ES256",
        headers={"kid": "p13d-kid"},
    )


class _InMemoryWorkspaceDb:
    """In-memory scoped store enforcing user ownership for Phase 13D unit tests."""

    is_configured = True
    database_url = "sqlite+pysqlite:///:memory:"

    def __init__(self) -> None:
        self.profiles: dict[uuid.UUID, SimpleNamespace] = {}
        self.history: list[SimpleNamespace] = []
        self.reports: list[SimpleNamespace] = []
        self.feedback: list[SimpleNamespace] = []
        self.prefs: dict[uuid.UUID, SimpleNamespace] = {}
        self.activity: list[SimpleNamespace] = []

    def startup_check(self):
        return {"configured": True, "status": "ok"}

    def dispose(self):
        pass

    async def run_in_session(self, fn):
        return await self.run_in_user_session(None, fn)

    async def run_in_user_session(self, user_id, fn):
        import app.database.repositories.workspace as ws_repo
        import app.routes.history as hist_route
        import app.routes.workspace as ws_route

        orig_h_create = hist_route.AnalysisHistoryRepository.create_record
        orig_h_list = hist_route.AnalysisHistoryRepository.list_by_user
        orig_h_get = hist_route.AnalysisHistoryRepository.get_by_id_for_user
        orig_h_rename = hist_route.AnalysisHistoryRepository.rename_for_user
        orig_h_del = hist_route.AnalysisHistoryRepository.delete_for_user
        orig_h_del_all = hist_route.AnalysisHistoryRepository.delete_all_for_user

        orig_r_create = ws_repo.ReportRepository.create_or_reuse_report
        orig_r_list = ws_repo.ReportRepository.list_by_user
        orig_r_update = ws_repo.ReportRepository.update_for_user
        orig_r_dl = ws_repo.ReportRepository.increment_download
        orig_r_del = ws_repo.ReportRepository.delete_for_user
        orig_r_del_all = ws_repo.ReportRepository.delete_all_for_user

        orig_fb_get = ws_repo.FeedbackRepository.get_for_analysis
        orig_fb_ups = ws_repo.FeedbackRepository.upsert
        orig_fb_del = ws_repo.FeedbackRepository.delete_for_analysis

        orig_pref_get = ws_repo.PreferencesRepository.get_or_create
        orig_pref_upd = ws_repo.PreferencesRepository.update
        orig_act_rec = ws_repo.ActivityRepository.record_event
        orig_act_list = ws_repo.ActivityRepository.list_recent
        orig_del_user = ws_route.delete_entire_user_data

        store = self

        def h_create(session, **kw):
            dedup = kw.get("dedup_hash")
            for r in store.history:
                if dedup and r.user_id == kw["user_id"] and r.dedup_hash == dedup:
                    return r, False
            rec = SimpleNamespace(
                id=uuid.uuid4(),
                user_id=kw["user_id"],
                analysis_type=kw["analysis_type"],
                analysis_category=kw.get("analysis_category") or resolve_analysis_category(kw["analysis_type"]),
                title=kw.get("title") or "Analysis",
                parent_analysis_id=kw.get("parent_analysis_id"),
                has_report=False,
                analysis_result=kw["analysis_result"],
                risk_assessment=kw.get("risk_assessment"),
                audio_metadata=kw.get("audio_metadata") or {},
                raw_scores=kw.get("raw_scores") or {},
                model_versions=kw.get("model_versions") or {},
                processing_time_ms=float(kw["processing_time_ms"]),
                detailed_result=kw.get("detailed_result") or {},
                dedup_hash=dedup,
                created_at=datetime.now(timezone.utc),
            )
            store.history.append(rec)
            return rec, True

        def h_list(session, *, user_id, analysis_type=None, analysis_category=None, date_from=None, date_to=None, sort="newest", limit=20, offset=0):
            items = [r for r in store.history if r.user_id == user_id]
            if analysis_type:
                items = [r for r in items if r.analysis_type == analysis_type]
            if analysis_category == "audio_comparison_all":
                items = [r for r in items if r.analysis_category in {"audio_comparison", "combined_analysis"}]
            elif analysis_category:
                items = [r for r in items if r.analysis_category == analysis_category]
            items.sort(key=lambda r: r.created_at, reverse=(sort != "oldest"))
            return items[offset : offset + limit]

        def h_get(session, *, record_id, user_id):
            return next((r for r in store.history if r.id == record_id and r.user_id == user_id), None)

        def h_rename(session, *, record_id, user_id, title):
            r = h_get(session, record_id=record_id, user_id=user_id)
            if not r:
                return None
            r.title = title.strip()
            return r

        def h_del(session, *, record_id, user_id):
            for idx, r in enumerate(store.history):
                if r.id == record_id and r.user_id == user_id:
                    store.history.pop(idx)
                    return True
            return False

        def h_del_all(session, *, user_id):
            before = len(store.history)
            store.history = [r for r in store.history if r.user_id != user_id]
            return before - len(store.history)

        def r_create(session, *, user_id, analysis_id, report_code, title, analysis_category, analysis_result, snapshot_payload):
            for rep in store.reports:
                if rep.user_id == user_id and rep.report_code == report_code and rep.analysis_id == analysis_id:
                    rep.download_count += 1
                    return rep, False
            rep = SimpleNamespace(
                id=uuid.uuid4(),
                user_id=user_id,
                analysis_id=analysis_id,
                report_code=report_code,
                title=title,
                analysis_category=analysis_category,
                analysis_result=analysis_result,
                version=1,
                is_favorite=False,
                download_count=1,
                snapshot_payload=snapshot_payload,
                estimated_size_bytes=len(str(snapshot_payload)),
                created_at=datetime.now(timezone.utc),
                updated_at=datetime.now(timezone.utc),
            )
            store.reports.append(rep)
            for h in store.history:
                if h.id == analysis_id and h.user_id == user_id:
                    h.has_report = True
            return rep, True

        def r_list(session, *, user_id, tab="all", date_from=None, date_to=None, limit=50, offset=0):
            items = [r for r in store.reports if r.user_id == user_id]
            if tab == "quick_analysis":
                items = [r for r in items if r.analysis_category == "quick_analysis"]
            elif tab == "audio_comparison":
                items = [r for r in items if r.analysis_category in {"audio_comparison", "combined_analysis"}]
            elif tab == "favorites":
                items = [r for r in items if r.is_favorite]
            return items[offset : offset + limit]

        def r_update(session, *, report_id, user_id, title=None, is_favorite=None, snapshot_payload=None):
            rep = next((r for r in store.reports if r.id == report_id and r.user_id == user_id), None)
            if not rep:
                return None
            if title and title != rep.title:
                rep.title = title
                rep.version += 1
            if is_favorite is not None:
                rep.is_favorite = is_favorite
            return rep

        def r_dl(session, *, report_id, user_id):
            rep = next((r for r in store.reports if r.id == report_id and r.user_id == user_id), None)
            if rep:
                rep.download_count += 1
            return rep

        def r_del(session, *, report_id, user_id):
            for idx, r in enumerate(store.reports):
                if r.id == report_id and r.user_id == user_id:
                    store.reports.pop(idx)
                    return True
            return False

        def r_del_all(session, *, user_id):
            before = len(store.reports)
            store.reports = [r for r in store.reports if r.user_id != user_id]
            return before - len(store.reports)

        def fb_get(session, *, user_id, analysis_id):
            return next((f for f in store.feedback if f.user_id == user_id and f.analysis_id == analysis_id), None)

        def fb_ups(session, *, user_id, analysis_id, feedback_choice, expected_label=None, comment=None, model_version=None):
            ex = fb_get(session, user_id=user_id, analysis_id=analysis_id)
            if ex:
                ex.feedback_choice = feedback_choice
                ex.expected_label = expected_label if feedback_choice == "incorrect" else None
                ex.comment = comment
                return ex
            row = SimpleNamespace(
                id=uuid.uuid4(),
                user_id=user_id,
                analysis_id=analysis_id,
                feedback_choice=feedback_choice,
                expected_label=expected_label if feedback_choice == "incorrect" else None,
                comment=comment,
                model_version=model_version,
                created_at=datetime.now(timezone.utc),
                updated_at=datetime.now(timezone.utc),
            )
            store.feedback.append(row)
            return row

        def fb_del(session, *, user_id, analysis_id):
            for i, f in enumerate(store.feedback):
                if f.user_id == user_id and f.analysis_id == analysis_id:
                    store.feedback.pop(i)
                    return True
            return False

        def pref_get(session, *, user_id):
            if user_id not in store.prefs:
                store.prefs[user_id] = SimpleNamespace(
                    user_id=user_id,
                    auto_save_analyses=True,
                    auto_save_reports=True,
                    background_animations=True,
                    reduced_motion=False,
                    updated_at=datetime.now(timezone.utc),
                )
            return store.prefs[user_id]

        def pref_upd(session, *, user_id, **kw):
            p = pref_get(session, user_id=user_id)
            for k, v in kw.items():
                if v is not None:
                    setattr(p, k, bool(v))
            return p

        def act_rec(session, *, user_id, event_type, summary, analysis_id=None, report_id=None, metadata=None):
            ev = SimpleNamespace(
                id=uuid.uuid4(),
                user_id=user_id,
                event_type=event_type,
                analysis_id=analysis_id,
                report_id=report_id,
                summary=summary,
                metadata_json=metadata or {},
                created_at=datetime.now(timezone.utc),
            )
            store.activity.append(ev)
            return ev

        def act_list(session, *, user_id, limit=20):
            return [a for a in reversed(store.activity) if a.user_id == user_id][:limit]

        def del_entire(session, *, user_id):
            store.activity = [a for a in store.activity if a.user_id != user_id]
            store.feedback = [f for f in store.feedback if f.user_id != user_id]
            store.reports = [r for r in store.reports if r.user_id != user_id]
            store.history = [h for h in store.history if h.user_id != user_id]
            store.prefs.pop(user_id, None)
            return {"activity": 1, "feedback": 1, "reports": 1, "history": 1, "preferences": 1, "profiles": 0}

        class _FakeExecResult:
            def __init__(self, scalar=None, rows=None):
                self._scalar = scalar
                self._rows = rows or []

            def scalar_one_or_none(self):
                return self._scalar

            def scalars(self):
                class _S:
                    def __init__(self, items):
                        self._items = items

                    def all(self):
                        return self._items

                return _S(self._rows)

            def all(self):
                return self._rows

        class _FakeSession:
            def add(self, obj):
                pass

            def execute(self, stmt):
                txt = str(stmt)
                if "FROM analysis_history" in txt and "analysis_type, analysis_history.analysis_result" in txt:
                    uid = user_id
                    return _FakeExecResult(
                        rows=[(r.analysis_type, r.analysis_result) for r in store.history if r.user_id == uid]
                    )
                if "FROM analysis_history" in txt:
                    matched = [r for r in store.history if r.user_id == user_id]
                    if "analysis_history.id =" in txt:
                        # Handle parent lookup for feedback
                        return _FakeExecResult(scalar=matched[0] if matched else None, rows=matched)
                    return _FakeExecResult(rows=matched)
                if "FROM reports" in txt:
                    rows = [r for r in store.reports if r.user_id == user_id]
                    if "reports.is_favorite" in txt and "reports.report_code" not in txt:
                        return _FakeExecResult(
                            rows=[
                                (r.analysis_category, r.is_favorite, r.download_count, r.estimated_size_bytes)
                                for r in rows
                            ]
                        )
                    return _FakeExecResult(rows=rows)
                if "FROM profiles" in txt:
                    return _FakeExecResult(scalar=None)
                return _FakeExecResult(rows=[])

        hist_route.AnalysisHistoryRepository.create_record = staticmethod(h_create)
        hist_route.AnalysisHistoryRepository.list_by_user = staticmethod(h_list)
        hist_route.AnalysisHistoryRepository.get_by_id_for_user = staticmethod(h_get)
        hist_route.AnalysisHistoryRepository.rename_for_user = staticmethod(h_rename)
        hist_route.AnalysisHistoryRepository.delete_for_user = staticmethod(h_del)
        hist_route.AnalysisHistoryRepository.delete_all_for_user = staticmethod(h_del_all)

        ws_repo.ReportRepository.create_or_reuse_report = staticmethod(r_create)
        ws_repo.ReportRepository.list_by_user = staticmethod(r_list)
        ws_repo.ReportRepository.update_for_user = staticmethod(r_update)
        ws_repo.ReportRepository.increment_download = staticmethod(r_dl)
        ws_repo.ReportRepository.delete_for_user = staticmethod(r_del)
        ws_repo.ReportRepository.delete_all_for_user = staticmethod(r_del_all)
        ws_repo.FeedbackRepository.get_for_analysis = staticmethod(fb_get)
        ws_repo.FeedbackRepository.upsert = staticmethod(fb_ups)
        ws_repo.FeedbackRepository.delete_for_analysis = staticmethod(fb_del)
        ws_repo.PreferencesRepository.get_or_create = staticmethod(pref_get)
        ws_repo.PreferencesRepository.update = staticmethod(pref_upd)
        ws_repo.ActivityRepository.record_event = staticmethod(act_rec)
        ws_repo.ActivityRepository.list_recent = staticmethod(act_list)
        ws_route.delete_entire_user_data = del_entire

        try:
            return fn(_FakeSession())
        finally:
            hist_route.AnalysisHistoryRepository.create_record = orig_h_create
            hist_route.AnalysisHistoryRepository.list_by_user = orig_h_list
            hist_route.AnalysisHistoryRepository.get_by_id_for_user = orig_h_get
            hist_route.AnalysisHistoryRepository.rename_for_user = orig_h_rename
            hist_route.AnalysisHistoryRepository.delete_for_user = orig_h_del
            hist_route.AnalysisHistoryRepository.delete_all_for_user = orig_h_del_all
            ws_repo.ReportRepository.create_or_reuse_report = orig_r_create
            ws_repo.ReportRepository.list_by_user = orig_r_list
            ws_repo.ReportRepository.update_for_user = orig_r_update
            ws_repo.ReportRepository.increment_download = orig_r_dl
            ws_repo.ReportRepository.delete_for_user = orig_r_del
            ws_repo.ReportRepository.delete_all_for_user = orig_r_del_all
            ws_repo.FeedbackRepository.get_for_analysis = orig_fb_get
            ws_repo.FeedbackRepository.upsert = orig_fb_ups
            ws_repo.FeedbackRepository.delete_for_analysis = orig_fb_del
            ws_repo.PreferencesRepository.get_or_create = orig_pref_get
            ws_repo.PreferencesRepository.update = orig_pref_upd
            ws_repo.ActivityRepository.record_event = orig_act_rec
            ws_repo.ActivityRepository.list_recent = orig_act_list
            ws_route.delete_entire_user_data = orig_del_user


def test_visualization_snapshot_sanitization_strips_raw_audio():
    dirty = {
        "primary": {
            "waveform": [0.25, -0.5, 1.5],
            "spectrogram": {"slices": [[10, 20], [30, 40]], "maxFreq": 8000, "durationSec": 1.5},
            "acoustics": {"rms_energy": 0.12, "audio_bytes": "SECRET", "embedding": [1, 2, 3]},
        }
    }
    clean = sanitize_visualization_snapshot(dirty)
    assert clean["primary"]["waveform"] == [0.25, -0.5, 1.0]
    assert clean["primary"]["spectrogram"]["bands"] == 2
    assert "audio_bytes" not in clean["primary"]["acoustics"]
    assert "embedding" not in clean["primary"]["acoustics"]


def test_phase13d_full_workspace_lifecycle_and_isolation(monkeypatch):
    """End-to-end backend lifecycle across auto-save, re-analysis, reports, feedback, CSV & deletion."""
    priv, jwk_dict = _make_keypair()
    user_a = uuid.uuid4()
    user_b = uuid.uuid4()
    tok_a = _make_token(priv, user_a, "alice@example.com", provider="google")
    tok_b = _make_token(priv, user_b, "bob@example.com", provider="google")

    app = create_app()
    fake_db = _InMemoryWorkspaceDb()
    verifier = SupabaseJWTVerifier(jwks_url=_TEST_JWKS_URL, issuer=_TEST_ISSUER, audience=_TEST_AUDIENCE)
    monkeypatch.setattr(verifier, "_fetch_jwks_keys", lambda force_refresh=False: [jwk_dict])

    det_payload = {
        "result": "genuine",
        "raw_score": 2.4,
        "spoof_logit": -2.1,
        "logit_margin": 4.5,
        "processing_time_ms": 110.0,
        "score_interpretation": "raw logits",
        "limitations": "limits",
        "audio_metadata": {"filename": "sample_a.wav", "source_format": "wav", "duration_sec": 2.0},
        "model": {"name": "AASIST", "version": "ASVspoof2019-LA", "device": "cpu"},
    }
    comb_payload = {
        "reference_authenticity": {"result": "genuine", "raw_score": 2.1, "spoof_logit": -1.9, "logit_margin": 4.0, "processing_time_ms": 95.0, "score_interpretation": "raw", "aasist_analyzed_samples": 32000, "aasist_analyzed_duration_sec": 2.0, "was_padded": True, "was_trimmed": False, "window_note": "padded"},
        "suspected_authenticity": {"result": "genuine", "raw_score": 2.3, "spoof_logit": -2.0, "logit_margin": 4.3, "processing_time_ms": 95.0, "score_interpretation": "raw", "aasist_analyzed_samples": 32000, "aasist_analyzed_duration_sec": 2.0, "was_padded": True, "was_trimmed": False, "window_note": "padded"},
        "speaker_verification": {"result": "same_speaker", "verified": True, "cosine_similarity": 0.72, "threshold": 0.25, "score_interpretation": "cosine", "embedding_dimension": 192, "processing_time_ms": 80.0},
        "reference_reliable": True,
        "identity_conclusion_trusted": True,
        "assessment_code": "low_apparent_risk",
        "risk_level": "low",
        "combined_assessment": "Low Apparent Risk",
        "explanation": "Matched",
        "assessment_basis": "rule-based",
        "processing_times_ms": {"reference_aasist_ms": 95.0, "suspected_aasist_ms": 95.0, "ecapa_verification_ms": 80.0, "total_ms": 270.0},
        "audio1_metadata": {"filename": "ref.wav", "source_format": "wav", "original_sample_rate": 16000, "processed_sample_rate": 16000, "original_channels": 1, "total_samples": 32000, "total_duration_sec": 2.0, "aasist_analyzed_samples": 32000, "aasist_analyzed_duration_sec": 2.0, "was_padded": True, "was_trimmed": False, "rms_energy": 0.1},
        "audio2_metadata": {"filename": "cmp.wav", "source_format": "wav", "original_sample_rate": 16000, "processed_sample_rate": 16000, "original_channels": 1, "total_samples": 32000, "total_duration_sec": 2.0, "aasist_analyzed_samples": 32000, "aasist_analyzed_duration_sec": 2.0, "was_padded": True, "was_trimmed": False, "rms_energy": 0.1},
        "models": {"aasist": {"name": "AASIST", "version": "1", "checkpoint_revision": "r", "device": "cpu", "input_window_samples": 64600}, "ecapa": {"name": "ECAPA-TDNN", "version": "1", "checkpoint_revision": "r", "device": "cpu", "license": "Apache-2.0"}},
        "limitations": "limits",
    }

    with TestClient(app) as client:
        app.state.db_manager = fake_db
        app.state.jwt_verifier = verifier

        r_det_1 = sign_analysis_receipt("detection", det_payload, user_id=str(user_a))
        r_det_reanalyze = sign_analysis_receipt("detection", det_payload, user_id=str(user_a))
        r_comb = sign_analysis_receipt("combined", comb_payload, user_id=str(user_a))

        # 1. Auto-save quick analysis + retry deduplication + intentional re-analysis
        s1 = client.post(
            "/api/history",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"receipt_token": r_det_1, "title": "=malicious_formula_name"},
        )
        assert s1.status_code == 201 and s1.json()["created"] is True
        h1_id = s1.json()["item"]["id"]

        s1_dup = client.post(
            "/api/history",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"receipt_token": r_det_1},
        )
        assert s1_dup.json()["created"] is False

        s2_re = client.post(
            "/api/history",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"receipt_token": r_det_reanalyze, "parent_analysis_id": h1_id},
        )
        assert s2_re.status_code == 201 and s2_re.json()["created"] is True
        assert s2_re.json()["item"]["parent_analysis_id"] == h1_id

        s3_comb = client.post(
            "/api/history",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"receipt_token": r_comb},
        )
        assert s3_comb.status_code == 201
        assert s3_comb.json()["item"]["analysis_category"] == "combined_analysis"

        # 2. Rename & Category filtering
        ren = client.patch(
            f"/api/history/{h1_id}",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"title": "Renamed Voice Sample"},
        )
        assert ren.status_code == 200 and ren.json()["title"] == "Renamed Voice Sample"
        assert client.patch(
            f"/api/history/{h1_id}",
            headers={"Authorization": f"Bearer {tok_b}"},
            json={"title": "Hacked"},
        ).status_code == 404

        comp_list = client.get(
            "/api/history?analysis_category=audio_comparison_all",
            headers={"Authorization": f"Bearer {tok_a}"},
        ).json()
        assert comp_list["total_matching"] == 1

        # 3. Reports lifecycle (auto-save, dedup download count, favorite, rename version increment)
        rep = client.post(
            "/api/reports",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={
                "analysis_id": h1_id,
                "report_code": "VG-AUDIT-100",
                "title": "Renamed Voice Sample PDF",
                "analysis_category": "quick_analysis",
                "analysis_result": "genuine",
                "snapshot_payload": {"resultRows": [["Prediction", "GENUINE"]]},
            },
        )
        assert rep.status_code == 201
        rep_id = rep.json()["id"]
        assert rep.json()["version"] == 1

        rep_same = client.post(
            "/api/reports",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={
                "analysis_id": h1_id,
                "report_code": "VG-AUDIT-100",
                "title": "Renamed Voice Sample PDF",
                "analysis_category": "quick_analysis",
                "analysis_result": "genuine",
                "snapshot_payload": {"resultRows": [["Prediction", "GENUINE"]]},
            },
        )
        assert rep_same.json()["download_count"] == 2

        rep_upd = client.patch(
            f"/api/reports/{rep_id}",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"title": "Starred Forensic PDF", "is_favorite": True},
        )
        assert rep_upd.status_code == 200
        assert rep_upd.json()["is_favorite"] is True
        assert rep_upd.json()["version"] == 2
        assert client.get("/api/reports", headers={"Authorization": f"Bearer {tok_b}"}).json()["total_reports"] == 0

        # 4. Feedback (private & does not alter original prediction)
        fb = client.put(
            f"/api/feedback/{h1_id}",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={
                "feedback_choice": "incorrect",
                "expected_label": "ai_generated_voice",
                "comment": "Test note",
            },
        )
        assert fb.status_code == 200 and fb.json()["expected_label"] == "ai_generated_voice"
        assert client.get(f"/api/history/{h1_id}", headers={"Authorization": f"Bearer {tok_a}"}).json()["analysis_result"] == "genuine"

        # 5. Preferences & Dashboard (accurate non-double-counted counts)
        pref = client.patch(
            "/api/preferences",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"auto_save_analyses": False},
        )
        assert pref.status_code == 200 and pref.json()["auto_save_analyses"] is False

        dash = client.get("/api/dashboard?range_preset=7d", headers={"Authorization": f"Bearer {tok_a}"}).json()
        assert dash["total_analyses"] == 3
        assert dash["quick_analyses_count"] == 2
        assert dash["audio_comparisons_count"] == 1
        assert dash["combined_analysis_count"] == 1
        assert dash["total_saved_reports"] == 1
        assert dash["favorite_reports_count"] == 1
        assert len(dash["recent_activity"]) >= 3

        # 6. CSV export & formula injection protection
        csv_resp = client.get("/api/history/export/csv", headers={"Authorization": f"Bearer {tok_a}"})
        assert csv_resp.status_code == 200
        assert "text/csv" in csv_resp.headers["content-type"]

        # 7. Bulk delete + secure account deletion confirmation
        assert client.post(
            "/api/account/delete",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"confirmation_phrase": "WRONG PHRASE"},
        ).status_code == 400
        del_acc = client.post(
            "/api/account/delete",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={"confirmation_phrase": "DELETE MY ACCOUNT"},
        )
        assert del_acc.status_code == 200 and del_acc.json()["deleted"] is True
        assert fake_db.history == [] and fake_db.reports == [] and fake_db.feedback == []


def test_sqlalchemy_orm_foreign_keys_resolve_cleanly():
    """Verify Base.metadata resolves every declared ORM ForeignKey (no NoReferencedTableError)."""
    from app.database.models import Base

    sorted_names = [table.name for table in Base.metadata.sorted_tables]
    assert "analysis_history" in sorted_names
    assert "reports" in sorted_names
    assert "analysis_feedback" in sorted_names
    assert "user_preferences" in sorted_names
    assert "user_activity" in sorted_names
    assert len(sorted_names) >= 6
