"""Pydantic schemas for combined AASIST + ECAPA-TDNN analysis."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.detection import (
    AudioQualitySchema,
    GuestQuotaSchema,
    ModelInfoSchema,
    QualityWarningSchema,
    WindowScoreSchema,
)
from app.schemas.speaker import SpeakerModelInfoSchema


class CombinedAudioMetadataSchema(BaseModel):
    """Unified audio metadata preserving both total length and AASIST window coverage."""

    filename: str | None = None
    source_format: Literal["wav", "webm", "mp3", "ogg", "m4a", "flac", "pcm"]
    original_sample_rate: int
    processed_sample_rate: int
    original_channels: int
    total_samples: int
    total_duration_sec: float
    aasist_analyzed_samples: int
    aasist_analyzed_duration_sec: float
    coverage_ratio: float = 1.0
    window_count: int = 1
    was_padded: bool
    was_trimmed: bool
    rms_energy: float


class CombinedAuthenticitySchema(BaseModel):
    """Individual AASIST authenticity prediction for one recording."""

    result: Literal["genuine", "spoof"]
    raw_score: float = Field(..., description="Raw unnormalized bonafide logit output[:, 1].")
    spoof_logit: float = Field(..., description="Raw unnormalized spoof logit output[:, 0].")
    logit_margin: float
    score_interpretation: str
    processing_time_ms: float
    analysis_mode: Literal["first_window", "full_recording"] = "first_window"
    aggregation_method: str = "first_window"
    window_count: int = 1
    coverage_ratio: float = 1.0
    aasist_analyzed_samples: int
    aasist_analyzed_duration_sec: float
    was_padded: bool
    was_trimmed: bool
    window_note: str
    is_inconclusive: bool = False
    window_scores: list[WindowScoreSchema] = Field(default_factory=list)


class CombinedSpeakerSchema(BaseModel):
    """ECAPA-TDNN speaker verification prediction between reference and suspected voice."""

    result: Literal["same_speaker", "different_speaker"]
    verified: bool
    cosine_similarity: float = Field(..., ge=-1.0, le=1.0)
    threshold: float
    score_interpretation: str
    embedding_dimension: int
    processing_time_ms: float
    reliability_status: Literal["reliable", "caution_quality", "inconclusive"] = "reliable"
    is_inconclusive: bool = False


class CombinedProcessingTimesSchema(BaseModel):
    """Individual and total sequential CPU processing times in milliseconds."""

    reference_aasist_ms: float
    suspected_aasist_ms: float
    ecapa_verification_ms: float
    total_ms: float


class CombinedModelsInfoSchema(BaseModel):
    """Metadata for both loaded models."""

    aasist: ModelInfoSchema
    ecapa: SpeakerModelInfoSchema
    pipeline_version: str = "phase12-v1"


class CombinedAnalysisResponse(BaseModel):
    """Response payload for POST /api/analysis/combined."""

    reference_authenticity: CombinedAuthenticitySchema
    suspected_authenticity: CombinedAuthenticitySchema
    speaker_verification: CombinedSpeakerSchema
    reference_reliable: bool
    reference_reliability_warning: str | None = None
    identity_conclusion_trusted: bool
    is_inconclusive: bool = False
    reliability_status: Literal[
        "reliable", "caution_quality", "inconclusive", "untrusted_reference"
    ] = "reliable"
    quality_warnings: list[QualityWarningSchema] = Field(default_factory=list)
    audio1_quality: AudioQualitySchema | None = None
    audio2_quality: AudioQualitySchema | None = None
    assessment_code: Literal[
        "low_apparent_risk",
        "speaker_mismatch",
        "possible_voice_cloning",
        "suspected_synthetic_audio",
        "unreliable_reference",
        "inconclusive_quality",
    ]
    risk_level: Literal["low", "medium", "high", "untrusted_reference"]
    combined_assessment: str
    explanation: str
    why_this_result: list[str] = Field(default_factory=list)
    assessment_basis: str
    processing_times_ms: CombinedProcessingTimesSchema
    audio1_metadata: CombinedAudioMetadataSchema
    audio2_metadata: CombinedAudioMetadataSchema
    models: CombinedModelsInfoSchema
    limitations: str
    receipt_token: str | None = None
    guest_quota: GuestQuotaSchema | None = None
