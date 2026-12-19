"""Pydantic schemas for AASIST deepfake detection endpoints."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class QualityWarningSchema(BaseModel):
    """Structured pre-inference signal quality warning."""

    code: str
    severity: Literal["info", "warning", "critical"]
    message: str


class AudioQualitySchema(BaseModel):
    """Lightweight pre-inference signal quality metrics."""

    overall_quality: Literal["good", "fair", "poor"]
    reliability_impact: str
    duration_sec: float
    active_speech_sec: float
    speech_activity_ratio: float
    rms_energy: float
    rms_dbfs: float
    peak_amplitude: float
    clipping_ratio: float
    clipped_samples: int
    estimated_snr_db: float | None = None
    noise_floor_rms: float
    is_silent: bool
    has_insufficient_speech: bool
    has_low_energy: bool
    has_excessive_clipping: bool
    has_high_noise: bool
    is_short_duration: bool
    warnings: list[QualityWarningSchema] = Field(default_factory=list)
    quality_note: str


class WindowScoreSchema(BaseModel):
    """Per-window AASIST raw score breakdown for multi-window inspection."""

    window_index: int
    start_sec: float
    end_sec: float
    valid_samples: int
    valid_fraction: float
    was_padded: bool
    raw_score: float
    spoof_logit: float
    logit_margin: float
    result: Literal["genuine", "spoof"]


class ModelInfoSchema(BaseModel):
    """Metadata describing the loaded detection model."""

    name: str
    version: str
    checkpoint_revision: str
    device: str
    input_window_samples: int
    pipeline_version: str = "phase12-v1"


class AudioMetadataSchema(BaseModel):
    """Metadata extracted during audio preprocessing."""

    filename: str | None = None
    source_format: Literal["wav", "webm", "mp3", "ogg", "m4a", "flac", "pcm"]
    original_sample_rate: int
    processed_sample_rate: int
    original_channels: int
    original_samples: int
    duration_sec: float
    was_padded: bool
    was_trimmed: bool
    analyzed_samples: int = 0
    analyzed_duration_sec: float = 0.0
    coverage_ratio: float = 1.0
    window_count: int = 1


class RuleBasedRiskSchema(BaseModel):
    """Rule-based interpretation kept strictly separate from raw neural prediction."""

    level: Literal["low", "medium", "high", "inconclusive"]
    label: str
    basis: str


class GuestQuotaSchema(BaseModel):
    """Authoritative remaining anonymous guest free-trial analyses."""

    limit: int
    used: int
    remaining: int
    exhausted: bool
    guest_token: str | None = None


class DetectionAnalyzeResponse(BaseModel):
    """Response payload for POST /api/detection/analyze."""

    result: Literal["genuine", "spoof"] = Field(
        ...,
        description="Binary classification derived from AASIST class logits (bonafide >= spoof).",
    )
    raw_score: float = Field(
        ...,
        description="Raw unnormalized bonafide (genuine) logit output[:, 1] from AASIST.",
    )
    spoof_logit: float = Field(
        ...,
        description="Raw unnormalized spoof logit output[:, 0] from AASIST.",
    )
    logit_margin: float = Field(
        ...,
        description="Difference raw_score - spoof_logit; >= 0 maps to 'genuine', < 0 to 'spoof'.",
    )
    score_interpretation: str
    processing_time_ms: float
    analysis_mode: Literal["first_window", "full_recording"] = "first_window"
    aggregation_method: str = "first_window"
    window_count: int = 1
    analyzed_duration_sec: float = 0.0
    coverage_ratio: float = 1.0
    window_scores: list[WindowScoreSchema] = Field(default_factory=list)
    is_inconclusive: bool = False
    rule_based_risk: RuleBasedRiskSchema | None = None
    audio_quality: AudioQualitySchema | None = None
    why_this_result: list[str] = Field(default_factory=list)
    model: ModelInfoSchema
    audio_metadata: AudioMetadataSchema
    limitations: str
    receipt_token: str | None = None
    guest_quota: GuestQuotaSchema | None = None
