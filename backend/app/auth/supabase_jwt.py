"""Supabase Auth JWT verification using official JWKS (ES256 / RS256)."""

from __future__ import annotations

import logging
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

import httpx
from jose import JWTError, jwt
from jose.exceptions import ExpiredSignatureError, JWTClaimsError

from app.config import settings

logger = logging.getLogger(__name__)

_ALLOWED_ALGORITHMS = ("ES256", "RS256", "EdDSA")


class AuthError(Exception):
    """Domain authentication/authorization error mapped cleanly to HTTP responses."""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


@dataclass(frozen=True)
class AuthenticatedUser:
    """Verified user identity extracted strictly from a validated Supabase JWT."""

    id: uuid.UUID
    email: str | None
    role: str
    full_name: str | None = None
    avatar_url: str | None = None
    email_verified: bool = False
    provider: str | None = None
    raw_claims: dict[str, Any] = field(default_factory=dict, repr=False)


class SupabaseJWTVerifier:
    """Thread-safe verifier for Supabase Auth access tokens via `.well-known/jwks.json`."""

    def __init__(
        self,
        *,
        jwks_url: str | None = None,
        issuer: str | None = None,
        audience: str | None = None,
        cache_ttl_sec: int | None = None,
        http_timeout_sec: float = 8.0,
    ) -> None:
        self._jwks_url = jwks_url
        self._issuer = issuer
        self._audience = audience
        self._cache_ttl_sec = cache_ttl_sec
        self._http_timeout_sec = http_timeout_sec
        self._lock = threading.Lock()
        self._cached_jwks: dict[str, Any] | None = None
        self._cached_at: float = 0.0

    @property
    def jwks_url(self) -> str:
        return self._jwks_url if self._jwks_url is not None else settings.get_supabase_jwks_url()

    @property
    def issuer(self) -> str:
        return self._issuer if self._issuer is not None else settings.get_supabase_issuer()

    @property
    def audience(self) -> str:
        return self._audience if self._audience is not None else settings.SUPABASE_JWT_AUDIENCE

    @property
    def cache_ttl_sec(self) -> int:
        return (
            self._cache_ttl_sec
            if self._cache_ttl_sec is not None
            else settings.SUPABASE_JWKS_CACHE_TTL_SEC
        )

    def clear_cache(self) -> None:
        with self._lock:
            self._cached_jwks = None
            self._cached_at = 0.0

    def _fetch_jwks_keys(self, *, force_refresh: bool = False) -> list[dict[str, Any]]:
        url = self.jwks_url
        if not url:
            raise AuthError(503, "Supabase authentication is not configured.")

        now = time.monotonic()
        with self._lock:
            if (
                not force_refresh
                and self._cached_jwks is not None
                and (now - self._cached_at) < self.cache_ttl_sec
            ):
                return list(self._cached_jwks.get("keys", []))

        try:
            with httpx.Client(timeout=self._http_timeout_sec) as client:
                resp = client.get(url)
                resp.raise_for_status()
                payload = resp.json()
        except Exception as exc:
            logger.warning("Failed to fetch Supabase JWKS from %s: %s", url, exc)
            raise AuthError(503, "Authentication service temporarily unavailable.") from exc

        keys = payload.get("keys")
        if not isinstance(keys, list) or not keys:
            raise AuthError(503, "Authentication service returned no signing keys.")

        with self._lock:
            self._cached_jwks = payload
            self._cached_at = time.monotonic()
        return list(keys)

    def _select_jwk(self, kid: str | None, alg: str) -> dict[str, Any]:
        keys = self._fetch_jwks_keys(force_refresh=False)
        match = self._find_matching_key(keys, kid=kid, alg=alg)
        if match is None:
            # Handle key rotation by forcing a one-time JWKS refresh
            keys = self._fetch_jwks_keys(force_refresh=True)
            match = self._find_matching_key(keys, kid=kid, alg=alg)
        if match is None:
            raise AuthError(401, "Invalid or unrecognized signing key.")
        return match

    @staticmethod
    def _find_matching_key(
        keys: list[dict[str, Any]], *, kid: str | None, alg: str
    ) -> dict[str, Any] | None:
        for key in keys:
            if key.get("use") not in (None, "sig"):
                continue
            key_alg = key.get("alg")
            if key_alg and key_alg != alg:
                continue
            if kid and key.get("kid") != kid:
                continue
            return key
        return None

    def verify_token(self, token: str) -> AuthenticatedUser:
        """Verify a Supabase JWT signature, issuer, audience, expiry, and role."""
        clean_token = (token or "").strip()
        if not clean_token:
            raise AuthError(401, "Authentication credentials were not provided.")

        if not self.issuer or not self.jwks_url:
            raise AuthError(503, "Supabase authentication is not configured.")

        try:
            header = jwt.get_unverified_header(clean_token)
        except JWTError as exc:
            raise AuthError(401, "Malformed authentication token header.") from exc

        alg = header.get("alg")
        if not alg or alg == "none" or alg not in _ALLOWED_ALGORITHMS:
            raise AuthError(401, "Unsupported authentication token signing algorithm.")

        kid = header.get("kid")
        jwk_dict = self._select_jwk(kid=kid, alg=alg)

        try:
            claims = jwt.decode(
                clean_token,
                jwk_dict,
                algorithms=[alg],
                audience=self.audience,
                issuer=self.issuer,
                options={
                    "verify_signature": True,
                    "verify_aud": True,
                    "verify_iat": False,
                    "verify_exp": True,
                    "verify_iss": True,
                    "require_exp": True,
                    "require_sub": True,
                },
            )
        except ExpiredSignatureError as exc:
            raise AuthError(401, "Authentication token has expired.") from exc
        except JWTClaimsError as exc:
            raise AuthError(401, f"Invalid token claims: {exc}") from exc
        except JWTError as exc:
            raise AuthError(401, "Invalid authentication token signature.") from exc

        role = str(claims.get("role") or "").strip().lower()
        if role != "authenticated":
            raise AuthError(403, "Authenticated user role required.")

        raw_sub = claims.get("sub")
        try:
            user_id = uuid.UUID(str(raw_sub))
        except (TypeError, ValueError) as exc:
            raise AuthError(401, "Invalid user identifier in authentication token.") from exc

        user_meta = claims.get("user_metadata")
        if not isinstance(user_meta, dict):
            user_meta = {}
        app_meta = claims.get("app_metadata")
        if not isinstance(app_meta, dict):
            app_meta = {}

        full_name = user_meta.get("full_name") or user_meta.get("name")
        avatar_url = user_meta.get("avatar_url") or user_meta.get("picture")
        email_verified = bool(
            user_meta.get("email_verified") or claims.get("email_verified")
        )
        provider = app_meta.get("provider")

        return AuthenticatedUser(
            id=user_id,
            email=claims.get("email"),
            role=role,
            full_name=str(full_name).strip() if full_name else None,
            avatar_url=str(avatar_url).strip() if avatar_url else None,
            email_verified=email_verified,
            provider=str(provider) if provider else None,
            raw_claims=dict(claims),
        )
