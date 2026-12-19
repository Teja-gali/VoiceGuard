"""Guest free-trial status route (`GET /api/guest/quota`)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.exc import SQLAlchemyError

from app.auth import AuthenticatedUser, get_optional_current_user
from app.auth.guest_trial import attach_guest_cookie, resolve_guest_identity
from app.config import settings
from app.database.connection import DatabaseError, DatabaseManager
from app.database.repositories.guest_trials import GuestTrialRepository

router = APIRouter(prefix="/api/guest", tags=["guest-trial"])


def _get_db_manager(request: Request) -> DatabaseManager:
    db_manager = getattr(request.app.state, "db_manager", None)
    if db_manager is None or not db_manager.is_configured or not hasattr(db_manager, "run_in_session"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Guest trial quota service is temporarily unavailable.",
        )
    return db_manager


@router.get(
    "/quota",
    summary="Check remaining guest free-trial analyses",
    description=(
        "Returns authoritative remaining guest analyses from PostgreSQL (max 2 shared "
        "across Quick Analysis, Audio Comparison, and Combined Analysis). Mints an HttpOnly "
        "signed guest cookie on first visit without writing a row until inference runs."
    ),
)
async def get_guest_quota(
    request: Request,
    response: Response,
    current_user: AuthenticatedUser | None = Depends(get_optional_current_user),
) -> dict:
    limit = int(settings.GUEST_TRIAL_MAX_ANALYSES)
    if current_user is not None:
        return {
            "authenticated": True,
            "bypass": True,
            "limit": limit,
            "used": 0,
            "remaining": None,
            "exhausted": False,
        }

    identity = resolve_guest_identity(request, mint_if_missing=True)
    attach_guest_cookie(response, request, identity)

    db_manager = _get_db_manager(request)
    try:
        status_info = await db_manager.run_in_session(
            lambda session: GuestTrialRepository.get_status(
                session,
                guest_id_hash=identity.guest_id_hash,
                max_analyses=limit,
                lock_ttl_sec=int(settings.GUEST_TRIAL_LOCK_TTL_SEC),
            )
        )
    except (DatabaseError, SQLAlchemyError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Guest trial quota service is temporarily unavailable.",
        ) from exc

    return {
        "authenticated": False,
        "bypass": False,
        "limit": status_info["limit"],
        "used": status_info["used"],
        "remaining": status_info["remaining"],
        "exhausted": status_info["exhausted"],
        "guest_token": identity.signed_token,
    }
