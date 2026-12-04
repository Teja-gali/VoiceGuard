"""Authenticated user identity and profile routes backed by Supabase Auth & PostgreSQL."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.exc import SQLAlchemyError

from app.auth import AuthenticatedUser, get_current_user
from app.database.connection import DatabaseError, DatabaseManager, sanitize_db_error
from app.database.repositories import ProfileRepository
from app.database.repositories.workspace import ActivityRepository
from app.schemas.profile import (
    AuthIdentityResponse,
    ProfileResponse,
    ProfileUpdateRequest,
)

router = APIRouter(tags=["auth & profiles"])


def _get_db_manager(request: Request) -> DatabaseManager:
    db_manager = getattr(request.app.state, "db_manager", None)
    if db_manager is None or not db_manager.is_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database service is unavailable.",
        )
    return db_manager


def _to_profile_response(profile, user: AuthenticatedUser) -> ProfileResponse:
    return ProfileResponse(
        id=profile.id,
        email=user.email,
        full_name=profile.full_name,
        avatar_url=profile.avatar_url,
        provider=user.provider,
        created_at=profile.created_at,
        updated_at=profile.updated_at,
    )


@router.get(
    "/api/auth/me",
    response_model=AuthIdentityResponse,
    summary="Get verified authenticated user identity",
)
async def get_authenticated_identity(
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> AuthIdentityResponse:
    """Return verified claims from the Bearer Supabase access token."""
    return AuthIdentityResponse(
        id=current_user.id,
        email=current_user.email,
        role=current_user.role,
        full_name=current_user.full_name,
        avatar_url=current_user.avatar_url,
        email_verified=current_user.email_verified,
        provider=current_user.provider,
    )


@router.get(
    "/api/profiles/me",
    response_model=ProfileResponse,
    summary="Get or provision the authenticated user's profile",
)
async def get_my_profile(
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> ProfileResponse:
    """Load the user's profile from `public.profiles`, seeding it safely on first login."""
    db_manager = _get_db_manager(request)

    def _op(session):
        profile = ProfileRepository.get_by_id(session, current_user.id)
        if profile is None:
            profile = ProfileRepository.upsert_profile(
                session,
                user_id=current_user.id,
                full_name=current_user.full_name,
                avatar_url=current_user.avatar_url,
            )
        return _to_profile_response(profile, current_user)

    try:
        resp = await db_manager.run_in_user_session(current_user.id, _op)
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
                event_type="profile_updated",
                summary=f"Updated display profile ({resp.full_name or 'unnamed'})",
            )
        )
    except Exception:
        pass
    return resp


@router.patch(
    "/api/profiles/me",
    response_model=ProfileResponse,
    summary="Update the authenticated user's profile",
)
@router.put(
    "/api/profiles/me",
    response_model=ProfileResponse,
    summary="Update the authenticated user's profile",
)
async def update_my_profile(
    payload: ProfileUpdateRequest,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> ProfileResponse:
    """Update editable profile metadata strictly for the verified JWT user ID."""
    db_manager = _get_db_manager(request)
    fields_set = payload.model_fields_set

    def _op(session):
        profile = ProfileRepository.get_by_id(session, current_user.id)
        if profile is None:
            profile = ProfileRepository.upsert_profile(
                session,
                user_id=current_user.id,
                full_name=payload.full_name
                if "full_name" in fields_set
                else current_user.full_name,
                avatar_url=payload.avatar_url
                if "avatar_url" in fields_set
                else current_user.avatar_url,
            )
        else:
            if "full_name" in fields_set:
                profile.full_name = payload.full_name
            if "avatar_url" in fields_set:
                profile.avatar_url = payload.avatar_url
            session.flush()
        return _to_profile_response(profile, current_user)

    try:
        resp = await db_manager.run_in_user_session(current_user.id, _op)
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
                event_type="profile_updated",
                summary=f"Updated display profile ({resp.full_name or 'unnamed'})",
            )
        )
    except Exception:
        pass
    return resp


@router.get(
    "/api/profiles/{target_user_id}",
    response_model=ProfileResponse,
    summary="Fetch profile by ID (owner only)",
)
async def get_profile_by_id(
    target_user_id: UUID,
    request: Request,
    current_user: AuthenticatedUser = Depends(get_current_user),
) -> ProfileResponse:
    """Enforce ownership check before accessing any user profile by UUID."""
    if target_user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you may only access your own profile.",
        )
    return await get_my_profile(request=request, current_user=current_user)
