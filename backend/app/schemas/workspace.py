"""Pydantic schemas for reports, feedback, preferences, dashboard & account deletion."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class ReportCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    analysis_id: UUID | None = None
    report_code: str = Field(..., min_length=4, max_length=64)
    title: str = Field(..., min_length=1, max_length=180)
    analysis_category: Literal["quick_analysis", "audio_comparison", "combined_analysis"]
    analysis_result: str = Field(..., min_length=1, max_length=64)
    snapshot_payload: dict[str, Any] = Field(default_factory=dict)


class ReportUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=180)
    is_favorite: bool | None = None
    snapshot_payload: dict[str, Any] | None = None


class ReportItemResponse(BaseModel):
    id: UUID
    user_id: UUID
    analysis_id: UUID | None = None
    report_code: str
    title: str
    analysis_category: Literal["quick_analysis", "audio_comparison", "combined_analysis"]
    analysis_result: str
    version: int
    is_favorite: bool
    download_count: int
    snapshot_payload: dict[str, Any]
    estimated_size_bytes: int
    created_at: datetime
    updated_at: datetime


class ReportListResponse(BaseModel):
    items: list[ReportItemResponse]
    total_reports: int
    quick_analysis_reports: int
    audio_comparison_reports: int
    favorite_reports: int
    total_downloads: int
    total_storage_bytes: int


class FeedbackUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    feedback_choice: Literal["correct", "incorrect", "not_sure"]
    expected_label: Literal[
        "human_voice",
        "ai_generated_voice",
        "same_speaker",
        "different_speaker",
        "not_sure",
    ] | None = None
    comment: str | None = Field(default=None, max_length=1000)
    model_version: str | None = Field(default=None, max_length=160)


class FeedbackResponse(BaseModel):
    id: UUID
    user_id: UUID
    analysis_id: UUID
    feedback_choice: Literal["correct", "incorrect", "not_sure"]
    expected_label: str | None = None
    comment: str | None = None
    model_version: str | None = None
    created_at: datetime
    updated_at: datetime


class PreferencesResponse(BaseModel):
    user_id: UUID
    auto_save_analyses: bool
    auto_save_reports: bool
    background_animations: bool
    reduced_motion: bool
    updated_at: datetime


class PreferencesUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    auto_save_analyses: bool | None = None
    auto_save_reports: bool | None = None
    background_animations: bool | None = None
    reduced_motion: bool | None = None


class ActivityItemResponse(BaseModel):
    id: UUID
    event_type: str
    analysis_id: UUID | None = None
    report_id: UUID | None = None
    summary: str
    metadata_json: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class UsageDatePoint(BaseModel):
    date: str
    quick_analysis: int
    audio_comparison: int
    combined_analysis: int
    total: int


class DashboardAnalyticsResponse(BaseModel):
    range_preset: str
    total_analyses: int
    quick_analyses_count: int
    audio_comparisons_count: int
    pure_comparison_count: int
    combined_analysis_count: int
    likely_genuine_count: int
    suspected_ai_count: int
    inconclusive_count: int
    same_speaker_count: int
    different_speaker_count: int
    total_saved_reports: int
    total_downloaded_reports: int
    favorite_reports_count: int
    most_used_feature: str | None = None
    storage_usage_bytes: int
    account_created_at: datetime | None = None
    last_activity_at: datetime | None = None
    usage_by_date: list[UsageDatePoint] = Field(default_factory=list)
    recent_analyses: list[dict[str, Any]] = Field(default_factory=list)
    recent_reports: list[dict[str, Any]] = Field(default_factory=list)
    recent_activity: list[ActivityItemResponse] = Field(default_factory=list)


class AccountDeleteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    password: str | None = Field(default=None, min_length=1, max_length=256)
    confirmation_phrase: str = Field(..., min_length=3, max_length=64)


class AccountDeleteResponse(BaseModel):
    deleted: bool
    auth_user_deleted: bool
    deleted_counts: dict[str, int]
    message: str
