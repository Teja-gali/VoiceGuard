"""User-scoped repositories for reports, feedback, preferences, and activity."""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import delete, desc, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.database.models import (
    AnalysisFeedback,
    AnalysisHistory,
    Profile,
    ReportRecord,
    UserActivity,
    UserPreferences,
)
from app.database.repositories.analysis_history import (
    sanitize_jsonb_payload,
    sanitize_visualization_snapshot,
)


def _compute_report_dedup_key(
    *,
    user_id: uuid.UUID,
    analysis_id: uuid.UUID | None,
    report_code: str,
    analysis_category: str,
) -> str:
    base = {
        "user_id": str(user_id),
        "analysis_id": str(analysis_id) if analysis_id else None,
        "report_code": report_code,
        "analysis_category": analysis_category,
    }
    raw = json.dumps(base, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _sanitize_report_snapshot(payload: dict[str, Any] | None) -> dict[str, Any]:
    cleaned = sanitize_jsonb_payload(dict(payload or {}))
    if "visualization_snapshot" in cleaned and isinstance(cleaned["visualization_snapshot"], dict):
        vis = sanitize_visualization_snapshot(cleaned["visualization_snapshot"])
        if vis:
            cleaned["visualization_snapshot"] = vis
        else:
            cleaned.pop("visualization_snapshot", None)
    return cleaned


class ActivityRepository:
    """Append and inspect recent workspace audit events for the owner."""

    @staticmethod
    def record_event(
        session: Session,
        *,
        user_id: uuid.UUID,
        event_type: str,
        summary: str,
        analysis_id: uuid.UUID | None = None,
        report_id: uuid.UUID | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> UserActivity:
        ev = UserActivity(
            user_id=user_id,
            event_type=str(event_type)[:64],
            analysis_id=analysis_id,
            report_id=report_id,
            summary=str(summary)[:280],
            metadata_json=sanitize_jsonb_payload(metadata or {}),
        )
        session.add(ev)
        session.flush()
        return ev

    @staticmethod
    def list_recent(
        session: Session, *, user_id: uuid.UUID, limit: int = 20
    ) -> list[UserActivity]:
        bounded = max(1, min(limit, 50))
        stmt = (
            select(UserActivity)
            .where(UserActivity.user_id == user_id)
            .order_by(desc(UserActivity.created_at), desc(UserActivity.id))
            .limit(bounded)
        )
        return list(session.execute(stmt).scalars().all())


class PreferencesRepository:
    """Manage user auto-save and appearance preferences cleanly."""

    @staticmethod
    def get_or_create(session: Session, *, user_id: uuid.UUID) -> UserPreferences:
        pref = session.execute(
            select(UserPreferences).where(UserPreferences.user_id == user_id)
        ).scalar_one_or_none()
        if pref is None:
            pref = UserPreferences(
                user_id=user_id,
                auto_save_analyses=True,
                auto_save_reports=True,
                background_animations=True,
                reduced_motion=False,
            )
            session.add(pref)
            session.flush()
        return pref

    @staticmethod
    def update(
        session: Session,
        *,
        user_id: uuid.UUID,
        auto_save_analyses: bool | None = None,
        auto_save_reports: bool | None = None,
        background_animations: bool | None = None,
        reduced_motion: bool | None = None,
    ) -> UserPreferences:
        pref = PreferencesRepository.get_or_create(session, user_id=user_id)
        if auto_save_analyses is not None:
            pref.auto_save_analyses = bool(auto_save_analyses)
        if auto_save_reports is not None:
            pref.auto_save_reports = bool(auto_save_reports)
        if background_animations is not None:
            pref.background_animations = bool(background_animations)
        if reduced_motion is not None:
            pref.reduced_motion = bool(reduced_motion)
        session.flush()
        return pref


class FeedbackRepository:
    """User accuracy feedback isolated from model predictions and model parameters."""

    @staticmethod
    def get_for_analysis(
        session: Session, *, user_id: uuid.UUID, analysis_id: uuid.UUID
    ) -> AnalysisFeedback | None:
        return session.execute(
            select(AnalysisFeedback).where(
                AnalysisFeedback.user_id == user_id,
                AnalysisFeedback.analysis_id == analysis_id,
            )
        ).scalar_one_or_none()

    @staticmethod
    def upsert(
        session: Session,
        *,
        user_id: uuid.UUID,
        analysis_id: uuid.UUID,
        feedback_choice: str,
        expected_label: str | None = None,
        comment: str | None = None,
        model_version: str | None = None,
    ) -> AnalysisFeedback:
        existing = FeedbackRepository.get_for_analysis(
            session, user_id=user_id, analysis_id=analysis_id
        )
        clean_comment = comment.strip()[:1000] if isinstance(comment, str) and comment.strip() else None
        clean_expected = expected_label if feedback_choice == "incorrect" else None

        if existing is None:
            row = AnalysisFeedback(
                user_id=user_id,
                analysis_id=analysis_id,
                feedback_choice=feedback_choice,
                expected_label=clean_expected,
                comment=clean_comment,
                model_version=model_version[:160] if model_version else None,
            )
            session.add(row)
            session.flush()
            return row

        existing.feedback_choice = feedback_choice
        existing.expected_label = clean_expected
        existing.comment = clean_comment
        if model_version is not None:
            existing.model_version = model_version[:160]
        session.flush()
        return existing

    @staticmethod
    def delete_for_analysis(
        session: Session, *, user_id: uuid.UUID, analysis_id: uuid.UUID
    ) -> bool:
        row = FeedbackRepository.get_for_analysis(
            session, user_id=user_id, analysis_id=analysis_id
        )
        if row is None:
            return False
        session.delete(row)
        session.flush()
        return True


class ReportRepository:
    """Private versioned reproducible PDF report snapshots."""

    @staticmethod
    def create_or_reuse_report(
        session: Session,
        *,
        user_id: uuid.UUID,
        analysis_id: uuid.UUID | None,
        report_code: str,
        title: str,
        analysis_category: str,
        analysis_result: str,
        snapshot_payload: dict[str, Any],
    ) -> tuple[ReportRecord, bool]:
        cleaned_snap = _sanitize_report_snapshot(snapshot_payload)
        encoded_bytes = len(json.dumps(cleaned_snap, default=str).encode("utf-8"))
        dedup_key = _compute_report_dedup_key(
            user_id=user_id,
            analysis_id=analysis_id,
            report_code=report_code,
            analysis_category=analysis_category,
        )

        # Avoid duplicate report rows when the same report is downloaded repeatedly
        stmt = (
            pg_insert(ReportRecord)
            .values(
                id=uuid.uuid4(),
                user_id=user_id,
                analysis_id=analysis_id,
                report_code=report_code[:64],
                title=title.strip()[:180],
                analysis_category=analysis_category,
                analysis_result=analysis_result[:64],
                version=1,
                is_favorite=False,
                download_count=1,
                snapshot_payload=cleaned_snap,
                estimated_size_bytes=encoded_bytes,
                dedup_key=dedup_key,
            )
            .on_conflict_do_nothing(
                index_elements=["user_id", "dedup_key"],
                index_where=ReportRecord.dedup_key.is_not(None),
            )
            .returning(ReportRecord.id)
        )
        inserted_id = session.execute(stmt).scalar_one_or_none()
        if inserted_id is not None:
            row = ReportRepository.get_by_id_for_user(
                session, report_id=inserted_id, user_id=user_id
            )
            assert row is not None
            if analysis_id is not None:
                hist = session.execute(
                    select(AnalysisHistory).where(
                        AnalysisHistory.id == analysis_id,
                        AnalysisHistory.user_id == user_id,
                    )
                ).scalar_one_or_none()
                if hist is not None:
                    hist.has_report = True
                    session.flush()
            return row, True

        existing = session.execute(
            select(ReportRecord).where(
                ReportRecord.user_id == user_id,
                ReportRecord.dedup_key == dedup_key,
            )
        ).scalar_one()
        existing.download_count = int(existing.download_count or 0) + 1
        session.flush()
        return existing, False

    @staticmethod
    def list_by_user(
        session: Session,
        *,
        user_id: uuid.UUID,
        tab: str = "all",
        date_from: datetime | None = None,
        date_to: datetime | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> list[ReportRecord]:
        bounded_limit = max(1, min(limit, 100))
        bounded_offset = max(0, offset)
        stmt = select(ReportRecord).where(ReportRecord.user_id == user_id)
        if tab == "quick_analysis":
            stmt = stmt.where(ReportRecord.analysis_category == "quick_analysis")
        elif tab == "audio_comparison":
            stmt = stmt.where(
                ReportRecord.analysis_category.in_(["audio_comparison", "combined_analysis"])
            )
        elif tab == "combined_analysis":
            stmt = stmt.where(ReportRecord.analysis_category == "combined_analysis")
        elif tab == "favorites":
            stmt = stmt.where(ReportRecord.is_favorite.is_(True))

        if date_from is not None:
            stmt = stmt.where(ReportRecord.created_at >= date_from)
        if date_to is not None:
            stmt = stmt.where(ReportRecord.created_at <= date_to)

        stmt = (
            stmt.order_by(desc(ReportRecord.created_at), desc(ReportRecord.id))
            .limit(bounded_limit)
            .offset(bounded_offset)
        )
        return list(session.execute(stmt).scalars().all())

    @staticmethod
    def get_by_id_for_user(
        session: Session, *, report_id: uuid.UUID, user_id: uuid.UUID
    ) -> ReportRecord | None:
        return session.execute(
            select(ReportRecord).where(
                ReportRecord.id == report_id,
                ReportRecord.user_id == user_id,
            )
        ).scalar_one_or_none()

    @staticmethod
    def update_for_user(
        session: Session,
        *,
        report_id: uuid.UUID,
        user_id: uuid.UUID,
        title: str | None = None,
        is_favorite: bool | None = None,
        snapshot_payload: dict[str, Any] | None = None,
    ) -> ReportRecord | None:
        row = ReportRepository.get_by_id_for_user(
            session, report_id=report_id, user_id=user_id
        )
        if row is None:
            return None
        version_bump = False
        if title is not None and title.strip() and title.strip()[:180] != row.title:
            row.title = title.strip()[:180]
            version_bump = True
        if snapshot_payload is not None:
            cleaned = _sanitize_report_snapshot(snapshot_payload)
            row.snapshot_payload = cleaned
            row.estimated_size_bytes = len(json.dumps(cleaned, default=str).encode("utf-8"))
            version_bump = True
        if is_favorite is not None:
            row.is_favorite = bool(is_favorite)
        if version_bump:
            row.version = int(row.version or 1) + 1
        session.flush()
        return row

    @staticmethod
    def increment_download(
        session: Session, *, report_id: uuid.UUID, user_id: uuid.UUID
    ) -> ReportRecord | None:
        row = ReportRepository.get_by_id_for_user(
            session, report_id=report_id, user_id=user_id
        )
        if row is None:
            return None
        row.download_count = int(row.download_count or 0) + 1
        session.flush()
        return row

    @staticmethod
    def delete_for_user(
        session: Session, *, report_id: uuid.UUID, user_id: uuid.UUID
    ) -> bool:
        row = ReportRepository.get_by_id_for_user(
            session, report_id=report_id, user_id=user_id
        )
        if row is None:
            return False
        session.delete(row)
        session.flush()
        return True

    @staticmethod
    def delete_all_for_user(session: Session, *, user_id: uuid.UUID) -> int:
        res = session.execute(
            delete(ReportRecord).where(ReportRecord.user_id == user_id)
        )
        session.flush()
        return int(res.rowcount or 0)


def delete_entire_user_data(session: Session, *, user_id: uuid.UUID) -> dict[str, int]:
    """Delete all private workspace records belonging to `user_id` inside one transaction."""
    act_n = session.execute(delete(UserActivity).where(UserActivity.user_id == user_id)).rowcount or 0
    fb_n = session.execute(delete(AnalysisFeedback).where(AnalysisFeedback.user_id == user_id)).rowcount or 0
    rep_n = session.execute(delete(ReportRecord).where(ReportRecord.user_id == user_id)).rowcount or 0
    hist_n = session.execute(delete(AnalysisHistory).where(AnalysisHistory.user_id == user_id)).rowcount or 0
    pref_n = session.execute(delete(UserPreferences).where(UserPreferences.user_id == user_id)).rowcount or 0
    prof_n = session.execute(delete(Profile).where(Profile.id == user_id)).rowcount or 0
    session.flush()
    return {
        "activity": int(act_n),
        "feedback": int(fb_n),
        "reports": int(rep_n),
        "history": int(hist_n),
        "preferences": int(pref_n),
        "profiles": int(prof_n),
    }
