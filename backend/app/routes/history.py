"""Authenticated user analysis history routes backed by Supabase PostgreSQL + RLS."""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from app.auth import AuthenticatedUser, get_current_user
from app.auth.receipts import verify_analysis_receipt
from app.database.connection import DatabaseError, DatabaseManager, sanitize_db_error
from app.database.models import AnalysisHistory
from app.database.repositories.analysis_history import (
    AnalysisHistoryRepository,
    compute_analysis_dedup_hash,
    sanitize_jsonb_payload,
)
from app.schemas.history import (
    AnalysisHistoryItemResponse,
    HistoryListResponse,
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


def _to_item_response(row: AnalysisHistory) -> AnalysisHistoryItemResponse:
    return AnalysisHistoryItemResponse(
        id=row.id,
        user_id=row.user_id,
        analysis_type=row.analysis_type,
        analysis_result=row.analysis_result,
        risk_assessment=row.risk_assessment,
        audio_metadata=row.audio_metadata or {},
        raw_scores=row.raw_scores or {},
        model_versions=row.model_versions or {},
        processing_time_ms=float(row.processing_time_ms),
        detailed_result=row.detailed_result or {},
        created_at=row.created_at,
    )


@router.post(
    "",
    response_model=SaveHistoryResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Save a verified backend analysis result (opt-in)",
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
    detailed_result["visualization_stored"] = False

    dedup_hash = compute_analysis_dedup_hash(
        user_id=current_user.id,
        analysis_type=verified_data["analysis_type"],
        analysis_result=verified_data["analysis_result"],
        audio_metadata=verified_data.get("audio_metadata") or {},
        raw_scores=verified_data.get("raw_scores") or {},
    )

    def _op(session):
        row, created = AnalysisHistoryRepository.create_record(
            session,
            user_id=current_user.id,
            analysis_type=verified_data["analysis_type"],
            analysis_result=verified_data["analysis_result"],
            risk_assessment=verified_data.get("risk_assessment"),
            audio_metadata=verified_data.get("audio_metadata") or {},
            raw_scores=verified_data.get("raw_scores") or {},
            model_versions=verified_data.get("model_versions") or {},
            processing_time_ms=float(verified_data["processing_time_ms"]),
            detailed_result=detailed_result,
            dedup_hash=dedup_hash,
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
    analysis_result: str | None = None,
    limit: int = 30,
    offset: int = 0,
) -> HistoryListResponse:
    rows = AnalysisHistoryRepository.list_by_user(
        session,
        user_id=user_id,
        analysis_type=analysis_type,
        limit=limit,
        offset=offset,
    )
    if analysis_result:
        norm_res = analysis_result.strip().lower()
        rows = [r for r in rows if (r.analysis_result or "").lower() == norm_res]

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
    combined_count = sum(1 for t, _ in all_user_rows if t == "combined")
    speaker_count = sum(1 for t, _ in all_user_rows if t == "speaker_verification")

    items = [_to_item_response(r) for r in rows]
    return HistoryListResponse(
        items=items,
        total_returned=len(items),
        total_saved=total_saved,
        spoof_flagged_count=spoof_count,
        genuine_count=genuine_count,
        combined_count=combined_count,
        speaker_verification_count=speaker_count,
    )


@router.get(
    "/dashboard",
    response_model=HistoryListResponse,
    summary="Authenticated user dashboard statistics and recent saved analyses",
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
    "",
    response_model=HistoryListResponse,
    summary="List saved analysis history for the authenticated user",
)
async def list_my_history(
    request: Request,
    analysis_type: Literal["detection", "speaker_verification", "combined"] | None = Query(
        default=None
    ),
    analysis_result: str | None = Query(default=None, max_length=64),
    limit: int = Query(default=30, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> HistoryListResponse:
    """Return strictly the verified user's own saved records and DB-backed summary counts."""
    db_manager = _get_db_manager(request)

    def _op(session):
        return _build_history_summary_response(
            session,
            user_id=current_user.id,
            analysis_type=analysis_type,
            analysis_result=analysis_result,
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
    return {"deleted": True, "id": str(record_id)}
