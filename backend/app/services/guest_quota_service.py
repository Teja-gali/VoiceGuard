"""Shared async guest free-trial slot lifecycle helpers for analysis routes."""

from __future__ import annotations

import logging

from fastapi import HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app.auth.guest_trial import (
    GuestIdentity,
    GuestQuotaError,
    attach_guest_cookie,
)
from app.config import settings
from app.database.connection import DatabaseError, DatabaseManager
from app.database.repositories.guest_trials import GuestTrialRepository

logger = logging.getLogger(__name__)
GUEST_REMAINING_HEADER = "X-Guest-Quota-Remaining"


def _require_db_manager(request: Request) -> DatabaseManager:
    db_manager = getattr(request.app.state, "db_manager", None)
    if db_manager is None or not db_manager.is_configured or not hasattr(db_manager, "run_in_session"):
        raise GuestQuotaError(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "GUEST_QUOTA_UNAVAILABLE",
            "Guest free-trial service is temporarily unavailable. Please sign in or try again shortly.",
            remaining=0,
        )
    return db_manager


def build_guest_error_response(
    request: Request,
    identity: GuestIdentity,
    *,
    status_code: int,
    detail: str,
    code: str | None = None,
    remaining: int | None = None,
) -> JSONResponse:
    """Return a structured error JSONResponse while preserving the guest cookie/header."""
    payload: dict = {"detail": detail}
    if code is not None:
        payload["code"] = code
    if remaining is not None:
        payload["remaining"] = remaining
    payload["guest_token"] = identity.signed_token
    err_resp = JSONResponse(status_code=status_code, content=payload)
    attach_guest_cookie(err_resp, request, identity)
    if remaining is not None:
        err_resp.headers[GUEST_REMAINING_HEADER] = str(max(0, int(remaining)))
    return err_resp


async def reserve_guest_slot(
    request: Request,
    identity: GuestIdentity,
    endpoint: str,
) -> dict:
    """Atomically reserve one trial slot for an already-resolved guest identity."""
    db_manager = _require_db_manager(request)
    limit = int(settings.GUEST_TRIAL_MAX_ANALYSES)
    ip_daily_cap = int(settings.GUEST_TRIAL_IP_DAILY_CAP)
    lock_ttl_sec = int(settings.GUEST_TRIAL_LOCK_TTL_SEC)

    try:
        reserved = await db_manager.run_in_session(
            lambda session: GuestTrialRepository.reserve_slot(
                session,
                guest_id_hash=identity.guest_id_hash,
                ip_hash=identity.ip_hash,
                endpoint=endpoint,
                max_analyses=limit,
                ip_daily_cap=ip_daily_cap,
                lock_ttl_sec=lock_ttl_sec,
            )
        )
    except GuestQuotaError:
        raise
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        logger.warning("Guest quota DB reservation failed (%s): %s", endpoint, exc)
        raise GuestQuotaError(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "GUEST_QUOTA_UNAVAILABLE",
            "Guest free-trial service is temporarily unavailable. Please sign in or try again shortly.",
            remaining=0,
        ) from exc

    return reserved


async def commit_guest_slot(
    request: Request,
    identity: GuestIdentity,
    response: Response,
    endpoint: str,
) -> dict:
    """Commit a reserved trial slot after AI inference succeeds and attach headers."""
    db_manager = _require_db_manager(request)
    limit = int(settings.GUEST_TRIAL_MAX_ANALYSES)
    try:
        status_info = await db_manager.run_in_session(
            lambda session: GuestTrialRepository.commit_slot(
                session,
                guest_id_hash=identity.guest_id_hash,
                endpoint=endpoint,
                max_analyses=limit,
            )
        )
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        logger.warning("Guest quota DB commit failed (%s): %s", endpoint, exc)
        await release_guest_slot(request, identity)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Guest free-trial service could not finalize your analysis quota. Please try again.",
        ) from exc

    quota_payload = {
        "limit": status_info["limit"],
        "used": status_info["used"],
        "remaining": status_info["remaining"],
        "exhausted": status_info["exhausted"],
        "guest_token": identity.signed_token,
    }
    attach_guest_cookie(response, request, identity)
    response.headers[GUEST_REMAINING_HEADER] = str(quota_payload["remaining"])
    return quota_payload


async def release_guest_slot(request: Request, identity: GuestIdentity) -> None:
    """Best-effort slot release on failure/invalid audio/cancellation (never consumes quota)."""
    db_manager = getattr(request.app.state, "db_manager", None)
    if db_manager is None or not db_manager.is_configured:
        return
    try:
        await db_manager.run_in_session(
            lambda session: GuestTrialRepository.release_slot(
                session,
                guest_id_hash=identity.guest_id_hash,
            )
        )
    except Exception as exc:
        logger.warning("Best-effort guest quota release failed: %s", exc)
