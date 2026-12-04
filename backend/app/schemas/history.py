"""Pydantic schemas for authenticated `analysis_history` API routes."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class SaveHistoryRequest(BaseModel):
    """Request body for saving a verified backend analysis result to Supabase."""

    model_config = ConfigDict(extra="forbid")

    receipt_token: str = Field(
        ...,
        min_length=20,
        description="HMAC-signed receipt returned by /api/detection/analyze, /api/speaker/verify, or /api/analysis/combined.",
    )
    measured_acoustics: dict[str, Any] | None = Field(
        default=None,
        description="Optional client-measured acoustic properties (RMS, peak, F0, ZCR); audio bytes and embeddings are stripped.",
    )


class AnalysisHistoryItemResponse(BaseModel):
    """Single persisted history record scoped to the authenticated user."""

    id: UUID
    user_id: UUID
    analysis_type: Literal["detection", "speaker_verification", "combined"]
    analysis_result: str
    risk_assessment: Literal["low", "medium", "high", "untrusted_reference"] | None = None
    audio_metadata: dict[str, Any]
    raw_scores: dict[str, Any]
    model_versions: dict[str, Any]
    processing_time_ms: float
    detailed_result: dict[str, Any]
    created_at: datetime


class SaveHistoryResponse(BaseModel):
    """Response returned by POST /api/history."""

    created: bool
    item: AnalysisHistoryItemResponse


class HistoryListResponse(BaseModel):
    """Paginated list and summary metrics derived strictly from the user's real saved rows."""

    items: list[AnalysisHistoryItemResponse]
    total_returned: int
    total_saved: int
    spoof_flagged_count: int
    genuine_count: int
    combined_count: int
    speaker_verification_count: int
