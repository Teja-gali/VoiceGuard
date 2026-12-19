"""Pydantic schemas for ECAPA-TDNN speaker verification endpoints."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.detection import AudioQualitySchema, GuestQuotaSchema, QualityWarningSchema


class SpeakerModelInfoSchema(BaseModel):
    """Metadata describing the loaded speaker verification model."""

    name: str
    version: str
    checkpoint_revision: str
    device: str
    license: str
    pipeline_version: str = "phase12-v1"


class SpeakerAudioMetadataSchema(BaseModel):
    """Metadata extracted during 16 kHz mono preprocessing (no AASIST padding)."""

    filename: str | None = None
    source_format: Literal["wav", "webm", "mp3", "ogg", "m4a", "flac", "pcm"]
    original_sample_rate: int
    processed_sample_rate: int
    original_channels: int
    samples: int
    duration_sec: float
    rms_energy: float


class SpeakerVerifyResponse(BaseModel):
    """Response payload for POST /api/speaker/verify."""

    result: Literal["same_speaker", "different_speaker"] = Field(
        ...,
        description="Binary speaker verification decision comparing cosine_similarity against threshold.",
    )
    verified: bool = Field(
        ...,
        description="True when cosine_similarity >= threshold ('same_speaker'), False otherwise.",
    )
    cosine_similarity: float = Field(
        ...,
        ge=-1.0,
        le=1.0,
        description="Cosine similarity between 192-D ECAPA-TDNN embeddings in [-1.0, 1.0].",
    )
    threshold: float = Field(
        ...,
        description="Documented decision threshold applied to cosine_similarity.",
    )
    score_interpretation: str
    embedding_dimension: int
    processing_time_ms: float
    reliability_status: Literal["reliable", "caution_quality", "inconclusive"] = "reliable"
    is_inconclusive: bool = False
    quality_warnings: list[QualityWarningSchema] = Field(default_factory=list)
    audio1_quality: AudioQualitySchema | None = None
    audio2_quality: AudioQualitySchema | None = None
    why_this_result: list[str] = Field(default_factory=list)
    model: SpeakerModelInfoSchema
    audio1_metadata: SpeakerAudioMetadataSchema
    audio2_metadata: SpeakerAudioMetadataSchema
    limitations: str
    receipt_token: str | None = None
    guest_quota: GuestQuotaSchema | None = None
