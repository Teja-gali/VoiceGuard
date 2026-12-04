"""FastAPI dependencies for optional guest and strict authenticated user access."""

from __future__ import annotations

from fastapi import Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.auth.supabase_jwt import AuthError, AuthenticatedUser, SupabaseJWTVerifier

_bearer_scheme = HTTPBearer(auto_error=False)


def get_jwt_verifier(request: Request) -> SupabaseJWTVerifier:
    verifier = getattr(request.app.state, "jwt_verifier", None)
    if verifier is None:
        verifier = SupabaseJWTVerifier()
        request.app.state.jwt_verifier = verifier
    return verifier


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    verifier: SupabaseJWTVerifier = Depends(get_jwt_verifier),
) -> AuthenticatedUser:
    """Require a valid Supabase Bearer JWT and return the verified user identity."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=401,
            detail="Authentication required. Provide a valid Bearer access token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        return await run_in_threadpool(verifier.verify_token, credentials.credentials)
    except AuthError as exc:
        headers = {"WWW-Authenticate": "Bearer"} if exc.status_code == 401 else None
        raise HTTPException(status_code=exc.status_code, detail=exc.detail, headers=headers) from exc


async def get_optional_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    verifier: SupabaseJWTVerifier = Depends(get_jwt_verifier),
) -> AuthenticatedUser | None:
    """Allow anonymous guest requests while validating Bearer tokens if supplied."""
    if credentials is None:
        return None
    if credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=401,
            detail="Malformed Authorization header.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        return await run_in_threadpool(verifier.verify_token, credentials.credentials)
    except AuthError as exc:
        headers = {"WWW-Authenticate": "Bearer"} if exc.status_code == 401 else None
        raise HTTPException(status_code=exc.status_code, detail=exc.detail, headers=headers) from exc
