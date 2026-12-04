"""Authenticated workspace routes: Reports, Feedback, Preferences, Dashboard & Account Deletion."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError

from app.auth import AuthenticatedUser, get_current_user
from app.config import settings
from app.database.connection import DatabaseError, DatabaseManager, sanitize_db_error
from app.database.models import AnalysisHistory, Profile, ReportRecord
from app.database.repositories.analysis_history import (
    default_analysis_title,
    resolve_analysis_category,
)
from app.database.repositories.workspace import (
    ActivityRepository,
    FeedbackRepository,
    PreferencesRepository,
    ReportRepository,
    delete_entire_user_data,
)
from app.schemas.workspace import (
    AccountDeleteRequest,
    AccountDeleteResponse,
    ActivityItemResponse,
    DashboardAnalyticsResponse,
    FeedbackResponse,
    FeedbackUpsertRequest,
    PreferencesResponse,
    PreferencesUpdateRequest,
    ReportCreateRequest,
    ReportItemResponse,
    ReportListResponse,
    ReportUpdateRequest,
    UsageDatePoint,
)

router = APIRouter(tags=["workspace"])


def _get_db_manager(request: Request) -> DatabaseManager:
    db_manager = getattr(request.app.state, "db_manager", None)
    if db_manager is None or not db_manager.is_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service is unavailable.",
        )
    return db_manager


def _to_report_response(row: ReportRecord) -> ReportItemResponse:
    return ReportItemResponse(
        id=row.id,
        user_id=row.user_id,
        analysis_id=row.analysis_id,
        report_code=row.report_code,
        title=row.title,
        analysis_category=row.analysis_category,
        analysis_result=row.analysis_result,
        version=int(row.version),
        is_favorite=bool(row.is_favorite),
        download_count=int(row.download_count),
        snapshot_payload=row.snapshot_payload or {},
        estimated_size_bytes=int(row.estimated_size_bytes or 0),
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _to_feedback_response(row) -> FeedbackResponse:
    return FeedbackResponse(
        id=row.id,
        user_id=row.user_id,
        analysis_id=row.analysis_id,
        feedback_choice=row.feedback_choice,
        expected_label=row.expected_label,
        comment=row.comment,
        model_version=row.model_version,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _to_pref_response(row) -> PreferencesResponse:
    return PreferencesResponse(
        user_id=row.user_id,
        auto_save_analyses=bool(row.auto_save_analyses),
        auto_save_reports=bool(row.auto_save_reports),
        background_animations=bool(row.background_animations),
        reduced_motion=bool(row.reduced_motion),
        updated_at=row.updated_at,
    )


# ---------------------------------------------------------------------------
# Reports Endpoints (/api/reports)
# ---------------------------------------------------------------------------
@router.get("/api/reports", response_model=ReportListResponse)
async def list_my_reports(
    request: Request,
    tab: Literal["all", "quick_analysis", "audio_comparison", "combined_analysis", "favorites"] = Query(
        default="all"
    ),
    search: str | None = Query(default=None, max_length=120),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> ReportListResponse:
    db_manager = _get_db_manager(request)

    def _op(session):
        rows = ReportRepository.list_by_user(
            session,
            user_id=current_user.id,
            tab=tab,
            date_from=date_from,
            date_to=date_to,
            limit=100 if search else limit,
            offset=0 if search else offset,
        )
        if search:
            q = search.strip().lower()
            rows = [
                r
                for r in rows
                if q in (r.title or "").lower()
                or q in (r.report_code or "").lower()
                or q in (r.analysis_result or "").lower()
            ][offset : offset + limit]

        summary_rows = session.execute(
            select(
                ReportRecord.analysis_category,
                ReportRecord.is_favorite,
                ReportRecord.download_count,
                ReportRecord.estimated_size_bytes,
            ).where(ReportRecord.user_id == current_user.id)
        ).all()

        return ReportListResponse(
            items=[_to_report_response(r) for r in rows],
            total_reports=len(summary_rows),
            quick_analysis_reports=sum(1 for c, *_ in summary_rows if c == "quick_analysis"),
            audio_comparison_reports=sum(
                1 for c, *_ in summary_rows if c in {"audio_comparison", "combined_analysis"}
            ),
            favorite_reports=sum(1 for _, fav, *_ in summary_rows if fav),
            total_downloads=sum(int(dl or 0) for _, _, dl, _ in summary_rows),
            total_storage_bytes=sum(int(sz or 0) for _, _, _, sz in summary_rows),
        )

    try:
        return await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc


@router.post("/api/reports", response_model=ReportItemResponse, status_code=status.HTTP_201_CREATED)
async def create_or_record_report(
    body: ReportCreateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> ReportItemResponse:
    db_manager = _get_db_manager(request)

    def _op(session):
        row, created = ReportRepository.create_or_reuse_report(
            session,
            user_id=current_user.id,
            analysis_id=body.analysis_id,
            report_code=body.report_code,
            title=body.title,
            analysis_category=body.analysis_category,
            analysis_result=body.analysis_result,
            snapshot_payload=body.snapshot_payload,
        )
        ActivityRepository.record_event(
            session,
            user_id=current_user.id,
            event_type="report_generated" if created else "report_downloaded",
            analysis_id=row.analysis_id,
            report_id=row.id,
            summary=f"{'Saved' if created else 'Downloaded'} PDF report '{row.title}'",
            metadata={"report_code": row.report_code, "version": row.version},
        )
        return _to_report_response(row)

    try:
        return await db_manager.run_in_session(_op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc


@router.post("/api/reports/{report_id}/download", response_model=ReportItemResponse)
async def record_report_download(
    report_id: UUID,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> ReportItemResponse:
    db_manager = _get_db_manager(request)

    def _op(session):
        row = ReportRepository.increment_download(
            session, report_id=report_id, user_id=current_user.id
        )
        if row is None:
            return None
        return _to_report_response(row)

    try:
        item = await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc

    if item is None:
        raise HTTPException(status_code=404, detail="Saved report not found.")

    try:
        await db_manager.run_in_session(
            lambda session: ActivityRepository.record_event(
                session,
                user_id=current_user.id,
                event_type="report_downloaded",
                analysis_id=item.analysis_id,
                report_id=item.id,
                summary=f"Downloaded PDF report '{item.title}' (v{item.version})",
            )
        )
    except Exception:
        pass
    return item


@router.patch("/api/reports/{report_id}", response_model=ReportItemResponse)
async def update_my_report(
    report_id: UUID,
    body: ReportUpdateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> ReportItemResponse:
    db_manager = _get_db_manager(request)

    def _op(session):
        row = ReportRepository.update_for_user(
            session,
            report_id=report_id,
            user_id=current_user.id,
            title=body.title,
            is_favorite=body.is_favorite,
            snapshot_payload=body.snapshot_payload,
        )
        return _to_report_response(row) if row is not None else None

    try:
        item = await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc

    if item is None:
        raise HTTPException(status_code=404, detail="Saved report not found.")

    try:
        if body.is_favorite is not None:
            ev_type = "report_favorited"
            msg = f"{'Starred' if item.is_favorite else 'Unstarred'} report '{item.title}'"
        else:
            ev_type = "report_renamed"
            msg = f"Updated report '{item.title}' to v{item.version}"
        await db_manager.run_in_session(
            lambda session: ActivityRepository.record_event(
                session,
                user_id=current_user.id,
                event_type=ev_type,
                analysis_id=item.analysis_id,
                report_id=item.id,
                summary=msg,
            )
        )
    except Exception:
        pass
    return item


@router.delete("/api/reports/{report_id}")
async def delete_my_report(
    report_id: UUID,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    db_manager = _get_db_manager(request)

    try:
        deleted = await db_manager.run_in_user_session(
            current_user.id,
            lambda s: ReportRepository.delete_for_user(
                s, report_id=report_id, user_id=current_user.id
            ),
        )
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc

    if not deleted:
        raise HTTPException(status_code=404, detail="Saved report not found.")

    try:
        await db_manager.run_in_session(
            lambda s: ActivityRepository.record_event(
                s,
                user_id=current_user.id,
                event_type="report_deleted",
                report_id=report_id,
                summary="Deleted a saved report snapshot",
            )
        )
    except Exception:
        pass
    return {"deleted": True, "id": str(report_id)}


@router.delete("/api/reports")
async def delete_all_my_reports(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    db_manager = _get_db_manager(request)
    try:
        deleted_count = await db_manager.run_in_user_session(
            current_user.id,
            lambda s: ReportRepository.delete_all_for_user(s, user_id=current_user.id),
        )
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc

    try:
        await db_manager.run_in_session(
            lambda s: ActivityRepository.record_event(
                s,
                user_id=current_user.id,
                event_type="report_deleted",
                summary=f"Deleted all saved reports ({deleted_count} reports)",
                metadata={"deleted_count": deleted_count},
            )
        )
    except Exception:
        pass
    return {"deleted": True, "deleted_count": deleted_count}


# ---------------------------------------------------------------------------
# Feedback Endpoints (/api/feedback)
# ---------------------------------------------------------------------------
@router.get("/api/feedback/{analysis_id}", response_model=FeedbackResponse | None)
async def get_analysis_feedback(
    analysis_id: UUID,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> FeedbackResponse | None:
    db_manager = _get_db_manager(request)
    try:
        row = await db_manager.run_in_user_session(
            current_user.id,
            lambda s: FeedbackRepository.get_for_analysis(
                s, user_id=current_user.id, analysis_id=analysis_id
            ),
        )
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc
    return _to_feedback_response(row) if row is not None else None


@router.put("/api/feedback/{analysis_id}", response_model=FeedbackResponse)
async def upsert_analysis_feedback(
    analysis_id: UUID,
    body: FeedbackUpsertRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> FeedbackResponse:
    db_manager = _get_db_manager(request)

    def _op(session):
        parent = session.execute(
            select(AnalysisHistory).where(
                AnalysisHistory.id == analysis_id,
                AnalysisHistory.user_id == current_user.id,
            )
        ).scalar_one_or_none()
        if parent is None:
            return None
        row = FeedbackRepository.upsert(
            session,
            user_id=current_user.id,
            analysis_id=analysis_id,
            feedback_choice=body.feedback_choice,
            expected_label=body.expected_label,
            comment=body.comment,
            model_version=body.model_version,
        )
        return _to_feedback_response(row)

    try:
        resp = await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc

    if resp is None:
        raise HTTPException(status_code=404, detail="Saved analysis record not found.")

    try:
        await db_manager.run_in_session(
            lambda s: ActivityRepository.record_event(
                s,
                user_id=current_user.id,
                event_type="feedback_submitted",
                analysis_id=analysis_id,
                summary=f"Recorded result feedback ({body.feedback_choice})",
            )
        )
    except Exception:
        pass
    return resp


@router.delete("/api/feedback/{analysis_id}")
async def delete_analysis_feedback(
    analysis_id: UUID,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    db_manager = _get_db_manager(request)
    try:
        deleted = await db_manager.run_in_user_session(
            current_user.id,
            lambda s: FeedbackRepository.delete_for_analysis(
                s, user_id=current_user.id, analysis_id=analysis_id
            ),
        )
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc

    if not deleted:
        raise HTTPException(status_code=404, detail="Feedback entry not found.")
    return {"deleted": True, "analysis_id": str(analysis_id)}


# ---------------------------------------------------------------------------
# Preferences Endpoints (/api/preferences)
# ---------------------------------------------------------------------------
@router.get("/api/preferences", response_model=PreferencesResponse)
async def get_my_preferences(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> PreferencesResponse:
    db_manager = _get_db_manager(request)
    try:
        row = await db_manager.run_in_user_session(
            current_user.id,
            lambda s: PreferencesRepository.get_or_create(s, user_id=current_user.id),
        )
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc
    return _to_pref_response(row)


@router.patch("/api/preferences", response_model=PreferencesResponse)
@router.put("/api/preferences", response_model=PreferencesResponse)
async def update_my_preferences(
    body: PreferencesUpdateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> PreferencesResponse:
    db_manager = _get_db_manager(request)
    try:
        row = await db_manager.run_in_user_session(
            current_user.id,
            lambda s: PreferencesRepository.update(
                s,
                user_id=current_user.id,
                auto_save_analyses=body.auto_save_analyses,
                auto_save_reports=body.auto_save_reports,
                background_animations=body.background_animations,
                reduced_motion=body.reduced_motion,
            ),
        )
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc

    try:
        await db_manager.run_in_session(
            lambda s: ActivityRepository.record_event(
                s,
                user_id=current_user.id,
                event_type="preferences_updated",
                summary="Updated workspace privacy & appearance settings",
            )
        )
    except Exception:
        pass
    return _to_pref_response(row)


# ---------------------------------------------------------------------------
# Real User Dashboard Statistics (/api/dashboard)
# ---------------------------------------------------------------------------
def _resolve_range_window(
    range_preset: str, date_from: datetime | None, date_to: datetime | None
) -> tuple[datetime | None, datetime | None]:
    now = datetime.now(timezone.utc)
    if range_preset == "today":
        return now.replace(hour=0, minute=0, second=0, microsecond=0), now
    if range_preset == "7d":
        return now - timedelta(days=7), now
    if range_preset == "30d":
        return now - timedelta(days=30), now
    if range_preset == "custom":
        return date_from, date_to
    return None, None


@router.get("/api/dashboard", response_model=DashboardAnalyticsResponse)
async def get_workspace_dashboard(
    request: Request,
    range_preset: Literal["today", "7d", "30d", "custom", "all"] = Query(default="all"),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> DashboardAnalyticsResponse:
    """Compute real database metrics scoped strictly to the verified JWT user."""
    db_manager = _get_db_manager(request)
    start_dt, end_dt = _resolve_range_window(range_preset, date_from, date_to)

    def _op(session):
        hist_stmt = select(AnalysisHistory).where(AnalysisHistory.user_id == current_user.id)
        if start_dt is not None:
            hist_stmt = hist_stmt.where(AnalysisHistory.created_at >= start_dt)
        if end_dt is not None:
            hist_stmt = hist_stmt.where(AnalysisHistory.created_at <= end_dt)
        hist_rows = list(
            session.execute(hist_stmt.order_by(AnalysisHistory.created_at.desc())).scalars().all()
        )

        rep_stmt = select(ReportRecord).where(ReportRecord.user_id == current_user.id)
        if start_dt is not None:
            rep_stmt = rep_stmt.where(ReportRecord.created_at >= start_dt)
        if end_dt is not None:
            rep_stmt = rep_stmt.where(ReportRecord.created_at <= end_dt)
        rep_rows = list(
            session.execute(rep_stmt.order_by(ReportRecord.created_at.desc())).scalars().all()
        )

        prof = session.execute(
            select(Profile).where(Profile.id == current_user.id)
        ).scalar_one_or_none()
        acts = ActivityRepository.list_recent(session, user_id=current_user.id, limit=15)

        quick_count = 0
        pure_comp_count = 0
        combined_count = 0
        genuine_count = 0
        ai_count = 0
        inconclusive_count = 0
        same_spk = 0
        diff_spk = 0
        by_day: dict[str, dict[str, int]] = defaultdict(
            lambda: {"quick_analysis": 0, "audio_comparison": 0, "combined_analysis": 0, "total": 0}
        )

        hist_json_bytes = 0
        for r in hist_rows:
            cat = r.analysis_category or resolve_analysis_category(r.analysis_type)
            if cat == "combined_analysis":
                combined_count += 1
            elif cat == "audio_comparison":
                pure_comp_count += 1
            else:
                quick_count += 1

            res = (r.analysis_result or "").lower()
            details = r.detailed_result or {}
            if res == "inconclusive_quality" or (details.get("is_inconclusive") and res not in {"spoof", "possible_voice_cloning", "suspected_synthetic_audio"}):
                inconclusive_count += 1
            elif res in {"spoof", "possible_voice_cloning", "suspected_synthetic_audio", "unreliable_reference"}:
                ai_count += 1
            elif res in {"genuine", "low_apparent_risk", "speaker_mismatch"}:
                genuine_count += 1

            spk_res = ((details.get("speaker_verification") or {}).get("result") or "").lower()
            if res == "same_speaker" or spk_res == "same_speaker":
                same_spk += 1
            elif res == "different_speaker" or spk_res == "different_speaker":
                diff_spk += 1

            day_key = (
                r.created_at.astimezone(timezone.utc).strftime("%Y-%m-%d")
                if r.created_at
                else datetime.now(timezone.utc).strftime("%Y-%m-%d")
            )
            by_day[day_key][cat] = by_day[day_key].get(cat, 0) + 1
            by_day[day_key]["total"] += 1
            hist_json_bytes += len(str(r.detailed_result or ""))

        audio_comparisons_total = pure_comp_count + combined_count
        usage_by_date = [
            UsageDatePoint(date=d, **vals) for d, vals in sorted(by_day.items())
        ]

        most_used = None
        if hist_rows:
            most_used = (
                "Quick Voice Analysis"
                if quick_count >= audio_comparisons_total
                else "Audio Comparison"
            )

        rep_bytes = sum(int(r.estimated_size_bytes or 0) for r in rep_rows)
        total_downloads = sum(int(r.download_count or 0) for r in rep_rows)
        fav_reports = sum(1 for r in rep_rows if r.is_favorite)

        recent_analyses = [
            {
                "id": str(r.id),
                "title": r.title or default_analysis_title(r.analysis_type, r.audio_metadata),
                "analysis_category": r.analysis_category or resolve_analysis_category(r.analysis_type),
                "analysis_result": r.analysis_result,
                "risk_assessment": r.risk_assessment,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in hist_rows[:5]
        ]
        recent_reports = [
            {
                "id": str(r.id),
                "report_code": r.report_code,
                "title": r.title,
                "analysis_category": r.analysis_category,
                "analysis_result": r.analysis_result,
                "is_favorite": bool(r.is_favorite),
                "download_count": int(r.download_count),
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rep_rows[:5]
        ]
        last_act = acts[0].created_at if acts else (hist_rows[0].created_at if hist_rows else None)

        return DashboardAnalyticsResponse(
            range_preset=range_preset,
            total_analyses=len(hist_rows),
            quick_analyses_count=quick_count,
            audio_comparisons_count=audio_comparisons_total,
            pure_comparison_count=pure_comp_count,
            combined_analysis_count=combined_count,
            likely_genuine_count=genuine_count,
            suspected_ai_count=ai_count,
            inconclusive_count=inconclusive_count,
            same_speaker_count=same_spk,
            different_speaker_count=diff_spk,
            total_saved_reports=len(rep_rows),
            total_downloaded_reports=total_downloads,
            favorite_reports_count=fav_reports,
            most_used_feature=most_used,
            storage_usage_bytes=rep_bytes + hist_json_bytes,
            account_created_at=prof.created_at if prof else None,
            last_activity_at=last_act,
            usage_by_date=usage_by_date,
            recent_analyses=recent_analyses,
            recent_reports=recent_reports,
            recent_activity=[
                ActivityItemResponse(
                    id=a.id,
                    event_type=a.event_type,
                    analysis_id=a.analysis_id,
                    report_id=a.report_id,
                    summary=a.summary,
                    metadata_json=a.metadata_json or {},
                    created_at=a.created_at,
                )
                for a in acts
            ],
        )

    try:
        return await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc


# ---------------------------------------------------------------------------
# Secure Account Deletion (/api/account/delete)
# ---------------------------------------------------------------------------
async def _verify_supabase_password(email: str, password: str) -> bool:
    supa_url = (settings.SUPABASE_URL or "").strip().rstrip("/")
    pub_key = (settings.SUPABASE_PUBLISHABLE_KEY or "").strip()
    if not supa_url or not pub_key:
        raise HTTPException(status_code=503, detail="Authentication verification service unconfigured.")
    async with httpx.AsyncClient(timeout=10.0) as client:
        resp = await client.post(
            f"{supa_url}/auth/v1/token?grant_type=password",
            headers={"apikey": pub_key, "Content-Type": "application/json"},
            json={"email": email, "password": password},
        )
    return resp.status_code == 200


@router.post("/api/account/delete", response_model=AccountDeleteResponse)
async def delete_my_account(
    body: AccountDeleteRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> AccountDeleteResponse:
    """Securely re-authenticate and permanently delete all user data and account identity."""
    if body.confirmation_phrase.strip().upper() != "DELETE MY ACCOUNT":
        raise HTTPException(
            status_code=400,
            detail="Type exact confirmation phrase 'DELETE MY ACCOUNT' to confirm deletion.",
        )

    provider = (current_user.provider or "email").lower()
    if provider == "email":
        if not body.password:
            raise HTTPException(
                status_code=400,
                detail="Password re-authentication is required to delete an email/password account.",
            )
        if not current_user.email:
            raise HTTPException(status_code=400, detail="Verified email missing on account token.")
        ok = await _verify_supabase_password(current_user.email, body.password)
        if not ok:
            raise HTTPException(
                status_code=401,
                detail="Password verification failed. Account deletion aborted.",
            )

    db_manager = _get_db_manager(request)

    def _op(session):
        counts = delete_entire_user_data(session, user_id=current_user.id)
        auth_deleted = False
        if db_manager.database_url.startswith("postgresql"):
            res = session.execute(
                text("DELETE FROM auth.users WHERE id = :uid"),
                {"uid": str(current_user.id)},
            )
            auth_deleted = bool((res.rowcount or 0) > 0)
        return counts, auth_deleted

    try:
        counts, auth_deleted = await db_manager.run_in_session(_op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(status_code=503, detail=sanitize_db_error(exc)) from exc

    return AccountDeleteResponse(
        deleted=True,
        auth_user_deleted=auth_deleted,
        deleted_counts=counts,
        message=(
            "Account identity and all associated profile, preference, feedback, history, "
            "report, and activity records have been permanently deleted."
        ),
    )
