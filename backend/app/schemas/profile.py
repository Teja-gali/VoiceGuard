"""Pydantic schemas for authenticated user identity and profiles."""

from __future__ import annotations

from datetime import datetime
from urllib.parse import urlparse
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class AuthIdentityResponse(BaseModel):
    """Verified Supabase Auth user identity returned from GET /api/auth/me."""

    id: UUID
    email: str | None = None
    role: str
    full_name: str | None = None
    avatar_url: str | None = None
    email_verified: bool = False
    provider: str | None = None


class ProfileResponse(BaseModel):
    """Authenticated user's profile backed by `public.profiles` + verified JWT."""

    id: UUID
    email: str | None = None
    full_name: str | None = None
    avatar_url: str | None = None
    provider: str | None = None
    created_at: datetime
    updated_at: datetime


class ProfileUpdateRequest(BaseModel):
    """Validated user-editable profile fields (forbids client-supplied user IDs)."""

    model_config = ConfigDict(extra="forbid")

    full_name: str | None = Field(default=None, max_length=150)
    avatar_url: str | None = Field(default=None, max_length=1000)

    @field_validator("full_name")
    @classmethod
    def _clean_full_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        stripped = v.strip()
        return stripped or None

    @field_validator("avatar_url")
    @classmethod
    def _validate_avatar_url(cls, v: str | None) -> str | None:
        if v is None:
            return None
        stripped = v.strip()
        if not stripped:
            return None
        parsed = urlparse(stripped)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError("avatar_url must be a valid http:// or https:// URL.")
        return stripped
