"""Pydantic schemas for database health and future user/history persistence."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field


class DatabaseHealthSchema(BaseModel):
    """Sanitized PostgreSQL connectivity status (never exposes credentials)."""

    configured: bool
    status: Literal["ok", "unavailable", "unconfigured"]
    dialect: str | None = None
    pool_mode: str | None = None
    latency_ms: float | None = None
    tables_present: dict[str, bool] | None = None
    error: str | None = None


class ProfileRecordSchema(BaseModel):
    """Profile record linked to `auth.users(id)`."""

    id: UUID
    full_name: str | None = None
    avatar_url: str | None = None
    created_at: datetime
    updated_at: datetime


class AnalysisHistoryCreateSchema(BaseModel):
    """Validated input shape for future authenticated analysis persistence."""

    user_id: UUID
    analysis_type: Literal["detection", "speaker_verification", "combined"]
    analysis_result: str = Field(..., min_length=1, max_length=64)
    risk_assessment: Literal["low", "medium", "high", "untrusted_reference"] | None = None
    audio_metadata: dict[str, Any] = Field(default_factory=dict)
    raw_scores: dict[str, Any] = Field(default_factory=dict)
    model_versions: dict[str, Any] = Field(default_factory=dict)
    processing_time_ms: float = Field(..., ge=0.0)
    detailed_result: dict[str, Any] = Field(default_factory=dict)
    dedup_hash: str | None = Field(default=None, max_length=64)


class AnalysisHistoryRecordSchema(AnalysisHistoryCreateSchema):
    """Persisted analysis history row representation."""

    id: UUID
    created_at: datetime
