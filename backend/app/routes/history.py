"""Authenticated user analysis history routes backed by Supabase PostgreSQL + RLS."""

from __future__ import annotations

import csv
import io
from datetime import datetime, timezone
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.auth import AuthenticatedUser, get_current_user
from app.auth.receipts import verify_analysis_receipt
from app.database.connection import DatabaseError, DatabaseManager, sanitize_db_error
from app.database.models import AnalysisHistory
from app.database.repositories.analysis_history import (
    AnalysisHistoryRepository,
    compute_analysis_dedup_hash,
    default_analysis_title,
    resolve_analysis_category,
    sanitize_jsonb_payload,
    sanitize_visualization_snapshot,
)
from app.database.repositories.workspace import ActivityRepository
from app.schemas.history import (
    AnalysisHistoryItemResponse,
    HistoryListResponse,
    HistoryRenameRequest,
    SaveHistoryRequest,
    SaveHistoryResponse,
)

router = APIRouter(prefix="/api/history", tags=["history"])


def _get_db_manager(request: Request) -> DatabaseManager:
    db_manager = getattr(request.app.state, "db_manager", None)
    if db_manager is None or not db_manager.is_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service is unavailable.",
        )
    return db_manager


def _to_item_response(row: Any) -> AnalysisHistoryItemResponse:
    a_type = str(row.analysis_type)
    a_cat = getattr(row, "analysis_category", None) or resolve_analysis_category(a_type)
    audio_meta = row.audio_metadata or {}
    title = getattr(row, "title", None) or default_analysis_title(a_type, audio_meta)
    return AnalysisHistoryItemResponse(
        id=row.id,
        user_id=row.user_id,
        analysis_type=a_type,
        analysis_category=a_cat,
        title=title,
        parent_analysis_id=getattr(row, "parent_analysis_id", None),
        has_report=bool(getattr(row, "has_report", False)),
        analysis_result=row.analysis_result,
        risk_assessment=row.risk_assessment,
        audio_metadata=audio_meta,
        raw_scores=row.raw_scores or {},
        model_versions=row.model_versions or {},
        processing_time_ms=float(row.processing_time_ms),
        detailed_result=row.detailed_result or {},
        created_at=row.created_at,
    )


def _matches_result_filter(row: Any, result_filter: str) -> bool:
    norm = result_filter.strip().lower()
    res = (row.analysis_result or "").lower()
    details = row.detailed_result or {}
    if norm == "inconclusive":
        return bool(details.get("is_inconclusive")) or res == "inconclusive_quality"
    if norm == "genuine":
        return res in {"genuine", "low_apparent_risk", "speaker_mismatch"}
    if norm == "spoof":
        return res in {"spoof", "possible_voice_cloning", "suspected_synthetic_audio", "unreliable_reference"}
    if norm == "same_speaker":
        spk_res = ((details.get("speaker_verification") or {}).get("result") or "").lower()
        return res == "same_speaker" or spk_res == "same_speaker"
    if norm == "different_speaker":
        spk_res = ((details.get("speaker_verification") or {}).get("result") or "").lower()
        return res == "different_speaker" or spk_res == "different_speaker"
    return res == norm


def _matches_search(row: Any, query: str) -> bool:
    q = query.strip().lower()
    if not q:
        return True
    meta = row.audio_metadata or {}
    title = str(getattr(row, "title", "") or "").lower()
    f0 = str(meta.get("filename") or "").lower()
    f1 = str((meta.get("audio1") or {}).get("filename") or "").lower()
    f2 = str((meta.get("audio2") or {}).get("filename") or "").lower()
    res = str(row.analysis_result or "").lower()
    cat = str(getattr(row, "analysis_category", "") or "").lower()
    return q in title or q in f0 or q in f1 or q in f2 or q in res or q in cat


def _csv_safe(val: Any) -> str:
    text = "" if val is None else str(val)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


@router.post(
    "",
    response_model=SaveHistoryResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Save a verified backend analysis result",
)
async def save_analysis_history(
    body: SaveHistoryRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> SaveHistoryResponse:
    """Persist a backend-signed analysis result strictly for the verified JWT user."""
    try:
        verified_data = verify_analysis_receipt(
            body.receipt_token, expected_user_id=str(current_user.id)
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    db_manager = _get_db_manager(request)

    detailed_result = dict(verified_data.get("detailed_result") or {})
    if verified_data.get("analyzed_at_utc"):
        detailed_result["analyzed_at_utc"] = verified_data["analyzed_at_utc"]
    if body.measured_acoustics is not None:
        detailed_result["measured_acoustics"] = sanitize_jsonb_payload(body.measured_acoustics)

    clean_vis = sanitize_visualization_snapshot(body.visualization_snapshot)
    if clean_vis is not None:
        detailed_result["visualization_snapshot"] = clean_vis
        detailed_result["visualization_stored"] = True
    else:
        detailed_result["visualization_stored"] = False

    a_type = verified_data["analysis_type"]
    a_cat = verified_data.get("analysis_category") or resolve_analysis_category(a_type)
    a_meta = verified_data.get("audio_metadata") or {}
    clean_title = (body.title or "").strip()[:180] or default_analysis_title(a_type, a_meta)

    dedup_hash = compute_analysis_dedup_hash(
        user_id=current_user.id,
        analysis_type=a_type,
        analysis_result=verified_data["analysis_result"],
        audio_metadata=a_meta,
        raw_scores=verified_data.get("raw_scores") or {},
        receipt_id=verified_data.get("receipt_id"),
    )

    def _op(session):
        create_kwargs: dict[str, Any] = {
            "user_id": current_user.id,
            "analysis_type": a_type,
            "analysis_result": verified_data["analysis_result"],
            "risk_assessment": verified_data.get("risk_assessment"),
            "audio_metadata": a_meta,
            "raw_scores": verified_data.get("raw_scores") or {},
            "model_versions": verified_data.get("model_versions") or {},
            "processing_time_ms": float(verified_data["processing_time_ms"]),
            "detailed_result": detailed_result,
            "dedup_hash": dedup_hash,
        }
        if body.title is not None or body.parent_analysis_id is not None:
            create_kwargs["title"] = clean_title
        create_kwargs["analysis_category"] = a_cat
        if body.parent_analysis_id is not None:
            create_kwargs["parent_analysis_id"] = body.parent_analysis_id

        try:
            row, created = AnalysisHistoryRepository.create_record(session, **create_kwargs)
        except TypeError:
            # Backward-compat with lightweight mock repositories in legacy unit tests
            legacy_kwargs = {
                k: v
                for k, v in create_kwargs.items()
                if k not in {"analysis_category", "title", "parent_analysis_id"}
            }
            row, created = AnalysisHistoryRepository.create_record(session, **legacy_kwargs)

        if created and hasattr(session, "add"):
            ev_type = (
                "analysis_completed"
                if a_cat == "quick_analysis"
                else "audio_comparison_completed"
            )
            ActivityRepository.record_event(
                session,
                user_id=current_user.id,
                event_type=ev_type,
                analysis_id=row.id,
                summary=f"Completed {clean_title} ({row.analysis_result})",
                metadata={
                    "analysis_category": a_cat,
                    "analysis_result": row.analysis_result,
                    "is_reanalysis": bool(body.parent_analysis_id),
                },
            )
        return SaveHistoryResponse(created=created, item=_to_item_response(row))

    try:
        # Persist via backend role after verifying JWT user_id + HMAC server-signed receipt;
        # direct authenticated INSERT is revoked at DB level to block Supabase Data API forgery.
        return await db_manager.run_in_session(_op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=sanitize_db_error(exc),
        ) from exc


def _build_history_summary_response(
    session,
    *,
    user_id: UUID,
    analysis_type: Literal["detection", "speaker_verification", "combined"] | None = None,
    analysis_category: str | None = None,
    analysis_result: str | None = None,
    search: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    sort: Literal["newest", "oldest"] = "newest",
    limit: int = 30,
    offset: int = 0,
) -> HistoryListResponse:
    has_advanced_filter = bool(
        analysis_category or analysis_result or search or date_from or date_to or sort == "oldest"
    )
    list_kwargs: dict[str, Any] = {
        "user_id": user_id,
        "analysis_type": analysis_type,
        "limit": 100 if has_advanced_filter else limit,
        "offset": 0 if has_advanced_filter else offset,
    }
    if analysis_category or date_from or date_to or sort == "oldest":
        list_kwargs["analysis_category"] = analysis_category
        list_kwargs["date_from"] = date_from
        list_kwargs["date_to"] = date_to
        list_kwargs["sort"] = sort

    rows = AnalysisHistoryRepository.list_by_user(session, **list_kwargs)

    if analysis_result:
        rows = [r for r in rows if _matches_result_filter(r, analysis_result)]
    if search:
        rows = [r for r in rows if _matches_search(r, search)]

    total_matching = len(rows)
    if has_advanced_filter:
        rows = rows[offset : offset + limit]

    all_user_rows = session.execute(
        select(AnalysisHistory.analysis_type, AnalysisHistory.analysis_result).where(
            AnalysisHistory.user_id == user_id
        )
    ).all()

    total_saved = len(all_user_rows)
    spoof_count = sum(
        1
        for _, res in all_user_rows
        if res in {"spoof", "possible_voice_cloning", "suspected_synthetic_audio", "unreliable_reference"}
    )
    genuine_count = sum(
        1
        for _, res in all_user_rows
        if res in {"genuine", "low_apparent_risk", "speaker_mismatch"}
    )
    inconclusive_count = sum(
        1 for _, res in all_user_rows if res == "inconclusive_quality"
    )
    quick_count = sum(1 for t, _ in all_user_rows if t == "detection")
    combined_count = sum(1 for t, _ in all_user_rows if t == "combined")
    speaker_count = sum(1 for t, _ in all_user_rows if t == "speaker_verification")

    items = [_to_item_response(r) for r in rows]
    return HistoryListResponse(
        items=items,
        total_returned=len(items),
        total_matching=total_matching if has_advanced_filter else total_saved,
        total_saved=total_saved,
        spoof_flagged_count=spoof_count,
        genuine_count=genuine_count,
        inconclusive_count=inconclusive_count,
        combined_count=combined_count,
        speaker_verification_count=speaker_count,
        quick_analysis_count=quick_count,
        audio_comparison_total_count=speaker_count + combined_count,
    )


@router.get(
    "/dashboard",
    response_model=HistoryListResponse,
    summary="Authenticated user history summary metrics (Android-compatible)",
)
async def get_my_dashboard_summary(
    request: Request,
    limit: int = Query(default=5, ge=1, le=20),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> HistoryListResponse:
    """Return DB-backed summary counts and recent saved records strictly for the verified user."""
    db_manager = _get_db_manager(request)

    def _op(session):
        return _build_history_summary_response(
            session,
            user_id=current_user.id,
            limit=limit,
            offset=0,
        )

    try:
        return await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=sanitize_db_error(exc),
        ) from exc


@router.get(
    "/export/csv",
    summary="Export authenticated user's analysis history as CSV",
)
async def export_my_history_csv(
    request: Request,
    analysis_category: Literal[
        "all", "quick_analysis", "audio_comparison", "combined_analysis", "audio_comparison_all"
    ]
    | None = Query(default=None),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> StreamingResponse:
    """Stream CSV export containing metadata, predictions, scores, and timestamps."""
    db_manager = _get_db_manager(request)
    cat_filter = None if analysis_category in (None, "all") else analysis_category

    def _op(session):
        return AnalysisHistoryRepository.list_by_user(
            session,
            user_id=current_user.id,
            analysis_category=cat_filter,
            date_from=date_from,
            date_to=date_to,
            limit=100,
            offset=0,
        )

    try:
        rows = await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=sanitize_db_error(exc),
        ) from exc

    async def _record_export():
        def _ev(session):
            ActivityRepository.record_event(
                session,
                user_id=current_user.id,
                event_type="data_exported",
                summary=f"Exported {len(rows)} analysis records as CSV",
                metadata={"count": len(rows), "category": cat_filter or "all"},
            )

        await db_manager.run_in_session(_ev)

    try:
        await _record_export()
    except Exception:
        pass

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "analysis_id",
            "title",
            "analysis_category",
            "analysis_type",
            "analysis_result",
            "risk_assessment",
            "raw_score_or_cosine",
            "spoof_logit",
            "processing_time_ms",
            "filename_or_pair",
            "created_at_utc",
        ]
    )
    for row in rows:
        meta = row.audio_metadata or {}
        fname = meta.get("filename") or (
            f"{(meta.get('audio2') or {}).get('filename') or ''} vs {(meta.get('audio1') or {}).get('filename') or ''}".strip(" vs")
        )
        scores = row.raw_scores or {}
        primary_score = scores.get("raw_score", scores.get("cosine_similarity", ""))
        spoof_score = scores.get("spoof_logit", scores.get("suspected_spoof_logit", ""))
        writer.writerow(
            [
                _csv_safe(row.id),
                _csv_safe(getattr(row, "title", None) or default_analysis_title(row.analysis_type, meta)),
                _csv_safe(getattr(row, "analysis_category", None) or resolve_analysis_category(row.analysis_type)),
                _csv_safe(row.analysis_type),
                _csv_safe(row.analysis_result),
                _csv_safe(row.risk_assessment or ""),
                _csv_safe(primary_score),
                _csv_safe(spoof_score),
                _csv_safe(round(float(row.processing_time_ms), 2)),
                _csv_safe(fname),
                _csv_safe(row.created_at.astimezone(timezone.utc).isoformat() if row.created_at else ""),
            ]
        )

    buf.seek(0)
    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="VoiceGuard_History_{stamp}.csv"'
        },
    )


@router.get(
    "",
    response_model=HistoryListResponse,
    summary="List saved analysis history for the authenticated user",
)
async def list_my_history(
    request: Request,
    analysis_type: Literal["detection", "speaker_verification", "combined"] | None = Query(
        default=None
    ),
    analysis_category: Literal[
        "all", "quick_analysis", "audio_comparison", "combined_analysis", "audio_comparison_all"
    ]
    | None = Query(default=None),
    analysis_result: str | None = Query(default=None, max_length=64),
    search: str | None = Query(default=None, max_length=120),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    sort: Literal["newest", "oldest"] = Query(default="newest"),
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> HistoryListResponse:
    """Return strictly the verified user's own saved records and DB-backed summary counts."""
    db_manager = _get_db_manager(request)
    cat_filter = None if analysis_category in (None, "all") else analysis_category

    def _op(session):
        return _build_history_summary_response(
            session,
            user_id=current_user.id,
            analysis_type=analysis_type,
            analysis_category=cat_filter,
            analysis_result=analysis_result,
            search=search,
            date_from=date_from,
            date_to=date_to,
            sort=sort,
            limit=limit,
            offset=offset,
        )

    try:
        return await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=sanitize_db_error(exc),
        ) from exc


@router.delete(
    "",
    status_code=status.HTTP_200_OK,
    summary="Delete all saved analysis history for the authenticated user",
)
async def delete_all_my_history(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Remove all analysis_history rows belonging to the verified user."""
    db_manager = _get_db_manager(request)

    def _op(session):
        count = AnalysisHistoryRepository.delete_all_for_user(
            session, user_id=current_user.id
        )
        return count

    try:
        deleted_count = await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=sanitize_db_error(exc),
        ) from exc

    try:
        await db_manager.run_in_session(
            lambda session: ActivityRepository.record_event(
                session,
                user_id=current_user.id,
                event_type="history_deleted",
                summary=f"Cleared all saved analysis history ({deleted_count} records)",
                metadata={"deleted_count": deleted_count},
            )
        )
    except Exception:
        pass

    return {"deleted": True, "deleted_count": deleted_count}


@router.get(
    "/{record_id}",
    response_model=AnalysisHistoryItemResponse,
    summary="Fetch a single saved analysis record owned by the authenticated user",
)
async def get_my_history_item(
    record_id: UUID,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> AnalysisHistoryItemResponse:
    """Enforce ownership check before returning a saved analysis record."""
    db_manager = _get_db_manager(request)

    def _op(session):
        row = AnalysisHistoryRepository.get_by_id_for_user(
            session, record_id=record_id, user_id=current_user.id
        )
        return _to_item_response(row) if row is not None else None

    try:
        item = await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=sanitize_db_error(exc),
        ) from exc

    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Saved analysis record not found.",
        )
    return item


@router.patch(
    "/{record_id}",
    response_model=AnalysisHistoryItemResponse,
    summary="Rename a saved analysis record owned by the authenticated user",
)
async def rename_my_history_item(
    record_id: UUID,
    body: HistoryRenameRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> AnalysisHistoryItemResponse:
    """Update only the editable display title of an owned analysis record."""
    db_manager = _get_db_manager(request)

    def _op(session):
        row = AnalysisHistoryRepository.rename_for_user(
            session, record_id=record_id, user_id=current_user.id, title=body.title
        )
        return _to_item_response(row) if row is not None else None

    try:
        item = await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=sanitize_db_error(exc),
        ) from exc

    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Saved analysis record not found.",
        )

    try:
        await db_manager.run_in_session(
            lambda session: ActivityRepository.record_event(
                session,
                user_id=current_user.id,
                event_type="analysis_renamed",
                analysis_id=item.id,
                summary=f"Renamed analysis to '{item.title}'",
            )
        )
    except Exception:
        pass

    return item


@router.delete(
    "/{record_id}",
    status_code=status.HTTP_200_OK,
    summary="Delete a saved analysis record owned by the authenticated user",
)
async def delete_my_history_item(
    record_id: UUID,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Delete an analysis record only if it belongs to the verified user."""
    db_manager = _get_db_manager(request)

    def _op(session):
        return AnalysisHistoryRepository.delete_for_user(
            session, record_id=record_id, user_id=current_user.id
        )

    try:
        deleted = await db_manager.run_in_user_session(current_user.id, _op)
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=sanitize_db_error(exc),
        ) from exc

    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Saved analysis record not found.",
        )

    try:
        await db_manager.run_in_session(
            lambda session: ActivityRepository.record_event(
                session,
                user_id=current_user.id,
                event_type="history_deleted",
                analysis_id=record_id,
                summary="Deleted a saved analysis record",
            )
        )
    except Exception:
        pass

    return {"deleted": True, "id": str(record_id)}
