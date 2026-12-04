"""ECAPA-TDNN speaker embedding extraction and verification service."""

from __future__ import annotations

import gc
import math
import time
from typing import Any

import numpy as np
import torch
import torch.nn.functional as F
from speechbrain.inference.speaker import SpeakerRecognition

from app.config import settings
from app.models.ecapa import EcapaLoadError, load_ecapa_model
from app.utils.audio import (
    AudioValidationError,
    PreprocessedAudio,
    TARGET_SAMPLE_RATE,
    UploadAudioFormat,
    compute_rms_energy,
    preprocess_uploaded_audio,
)
from app.utils.audio_quality import AudioQualityReport, QualityWarning, assess_audio_quality

SPEAKER_SCORE_INTERPRETATION = (
    "cosine_similarity is the cosine similarity in [-1.0, 1.0] between two 192-dimensional "
    "L2-aligned ECAPA-TDNN speaker embeddings extracted from 16 kHz mono speech. "
    "Higher positive values indicate closer vocal identity. A calibrated decision threshold of "
    "{threshold:.2f} (validated on our 19-speaker calibration split and SpeechBrain VoxCeleb "
    "default) separates predictions: cosine_similarity >= {threshold:.2f} -> 'same_speaker', "
    "otherwise 'different_speaker'. Raw cosine similarity is NOT a calibrated probability or percentage."
)

SPEAKER_LIMITATIONS = (
    "Pretrained on VoxCeleb1 and VoxCeleb2 (mostly English speakers at 16 kHz; validated on "
    "37 speakers at 0.25 threshold: 93.75% held-out accuracy, 0.00% FAR, 12.90% FRR on noisy/short "
    "conditions). Verification accuracy degrades on short utterances (<2s), background noise, "
    "microphone mismatch, or cross-language shifts. Crucially, ECAPA-TDNN does NOT detect "
    "voice cloning: 20/23 matched-speaker deepfakes in our In-The-Wild evaluation exceeded 0.25 "
    "cosine similarity — always run AASIST / Combined Analysis for spoof protection."
)


class SpeakerVerificationError(RuntimeError):
    """Raised when ECAPA-TDNN inference fails or produces invalid embeddings."""


def _build_speaker_why_bullets(
    *,
    result: str,
    cosine_similarity: float,
    threshold: float,
    qual1: AudioQualityReport,
    qual2: AudioQualityReport,
    is_inconclusive: bool,
    warnings: list[QualityWarning],
) -> list[str]:
    margin = cosine_similarity - threshold
    bullets = [
        (
            f"ECAPA-TDNN compared full-duration 192-D speaker embeddings and measured cosine similarity "
            f"{cosine_similarity:.4f} vs threshold {threshold:.2f} (delta {margin:+.4f}), predicting '{result}'."
        ),
        (
            f"Reference signal quality: {qual1.overall_quality} ({qual1.duration_sec:.2f}s, "
            f"{qual1.active_speech_sec:.2f}s active speech); Comparison quality: {qual2.overall_quality} "
            f"({qual2.duration_sec:.2f}s, {qual2.active_speech_sec:.2f}s active speech)."
        ),
    ]
    if is_inconclusive:
        bullets.append(
            "Verification reliability is reduced due to poor recording quality, insufficient speech, "
            "or a borderline score close to the 0.25 decision threshold."
        )
    for w in warnings:
        if w.severity in ("warning", "critical"):
            bullets.append(f"Quality warning ({w.code}): {w.message}")
    bullets.append(
        "ECAPA-TDNN evaluates vocal identity similarity only — cloned/deepfake speech of the target "
        "speaker commonly exceeds 0.25 cosine similarity, so voice cloning cannot be ruled out without AASIST."
    )
    return bullets


class SpeakerService:
    """Manages lifecycle and CPU inference for pretrained SpeechBrain ECAPA-TDNN."""

    def __init__(
        self,
        *,
        model_dir: str = settings.ECAPA_MODEL_DIR,
        embedding_sha256: str | None = (
            settings.ECAPA_EMBEDDING_SHA256 if settings.ECAPA_VERIFY_CHECKSUM else None
        ),
        classifier_sha256: str | None = (
            settings.ECAPA_CLASSIFIER_SHA256 if settings.ECAPA_VERIFY_CHECKSUM else None
        ),
        device: str = settings.ECAPA_DEVICE,
        model_name: str = settings.ECAPA_MODEL_NAME,
        model_version: str = settings.ECAPA_MODEL_VERSION,
        checkpoint_revision: str = settings.ECAPA_CHECKPOINT_REV,
        similarity_threshold: float = settings.ECAPA_SIMILARITY_THRESHOLD,
        min_duration_sec: float = settings.ECAPA_MIN_DURATION_SEC,
        min_rms_energy: float = settings.ECAPA_MIN_RMS_ENERGY,
    ) -> None:
        self.model_dir = model_dir
        self.embedding_sha256 = embedding_sha256
        self.classifier_sha256 = classifier_sha256
        self.device = device
        self.model_name = model_name
        self.model_version = model_version
        self.checkpoint_revision = checkpoint_revision
        self.threshold = float(similarity_threshold)
        self.min_duration_sec = float(min_duration_sec)
        self.min_rms_energy = float(min_rms_energy)
        self._model: SpeakerRecognition | None = None
        self._load_error: str | None = None

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    @property
    def load_error(self) -> str | None:
        return self._load_error

    def load(self) -> None:
        """Load and verify the ECAPA-TDNN model once on application startup."""
        try:
            self._model = load_ecapa_model(
                self.model_dir,
                device=self.device,
                embedding_sha256=self.embedding_sha256,
                classifier_sha256=self.classifier_sha256,
            )
            self._load_error = None
        except EcapaLoadError as exc:
            self._model = None
            self._load_error = str(exc)
            raise

    def unload(self) -> None:
        """Release model reference on application shutdown."""
        self._model = None

    def _preprocess_for_speaker(
        self,
        audio_bytes: bytes,
        *,
        label: str,
        audio_format: UploadAudioFormat,
        sample_rate: int,
        channels: int,
    ) -> tuple[PreprocessedAudio, float, AudioQualityReport]:
        """Preprocess to 16 kHz mono float32 without AASIST padding and reject silence."""
        try:
            preprocessed = preprocess_uploaded_audio(
                audio_bytes,
                audio_format=audio_format,
                sample_rate=sample_rate,
                channels=channels,
                target_sample_rate=TARGET_SAMPLE_RATE,
                min_duration_sec=self.min_duration_sec,
                include_aasist_window=False,
            )
        except AudioValidationError as exc:
            raise AudioValidationError(f"{label}: {exc}") from exc

        rms = compute_rms_energy(preprocessed.waveform)
        if not math.isfinite(rms) or rms < self.min_rms_energy:
            raise AudioValidationError(
                f"{label}: Audio contains silence or insufficient speech energy "
                f"(RMS={rms:.6f}, minimum required={self.min_rms_energy:.6f})."
            )
        quality = assess_audio_quality(
            preprocessed.waveform, sample_rate=preprocessed.sample_rate
        )
        return preprocessed, rms, quality

    def _extract_embedding(self, waveform: np.ndarray) -> torch.Tensor:
        """Extract a 1D 192-dim ECAPA-TDNN embedding from a natural-length 16 kHz mono array."""
        assert self._model is not None
        contiguous = np.ascontiguousarray(waveform[None, :], dtype=np.float32)
        signal_tensor = torch.from_numpy(contiguous).to(self.device)
        embedding = self._model.encode_batch(signal_tensor, normalize=False)
        emb_1d = embedding.reshape(-1).detach()
        if emb_1d.numel() != 192:
            raise SpeakerVerificationError(
                f"Unexpected ECAPA embedding dimension {emb_1d.numel()}; expected 192."
            )
        if not torch.all(torch.isfinite(emb_1d)):
            raise SpeakerVerificationError("ECAPA produced non-finite speaker embedding values.")
        del signal_tensor
        return emb_1d

    def verify_preprocessed(
        self,
        prep1: PreprocessedAudio,
        rms1: float,
        prep2: PreprocessedAudio,
        rms2: float,
        *,
        filename1: str | None = None,
        filename2: str | None = None,
        qual1: AudioQualityReport | None = None,
        qual2: AudioQualityReport | None = None,
    ) -> dict[str, Any]:
        """Run ECAPA-TDNN speaker verification on already-preprocessed 16 kHz mono waveforms."""
        if self._model is None:
            detail = self._load_error or "ECAPA-TDNN speaker verification model is not loaded."
            raise EcapaLoadError(detail)

        started_at = time.perf_counter()
        q1 = qual1 or assess_audio_quality(prep1.waveform, sample_rate=prep1.sample_rate)
        q2 = qual2 or assess_audio_quality(prep2.waveform, sample_rate=prep2.sample_rate)

        try:
            self._model.eval()
            with torch.inference_mode():
                emb1 = self._extract_embedding(prep1.waveform)
                emb2 = self._extract_embedding(prep2.waveform)
                sim_val = float(
                    F.cosine_similarity(emb1.unsqueeze(0), emb2.unsqueeze(0), dim=-1).item()
                )
        except SpeakerVerificationError:
            raise
        except Exception as exc:
            raise SpeakerVerificationError(f"ECAPA-TDNN inference failed: {exc}") from exc
        finally:
            if prep1.duration_sec > 30.0 or prep2.duration_sec > 30.0:
                gc.collect()

        if not math.isfinite(sim_val):
            raise SpeakerVerificationError("Cosine similarity calculation produced a non-finite score.")

        # Clamp float32 rounding edge cases strictly into [-1.0, 1.0]
        cosine_similarity = max(-1.0, min(1.0, sim_val))
        is_same = cosine_similarity >= self.threshold
        result_label = "same_speaker" if is_same else "different_speaker"

        # Prefix warnings with slot role for clear UI display
        combined_warnings: list[QualityWarning] = [
            QualityWarning(code=f"AUDIO1_{w.code}", severity=w.severity, message=f"Reference: {w.message}")
            for w in q1.warnings
            if w.severity in ("warning", "critical")
        ] + [
            QualityWarning(code=f"AUDIO2_{w.code}", severity=w.severity, message=f"Comparison: {w.message}")
            for w in q2.warnings
            if w.severity in ("warning", "critical")
        ]

        poor_quality = (
            q1.overall_quality == "poor"
            or q2.overall_quality == "poor"
            or q1.has_insufficient_speech
            or q2.has_insufficient_speech
        )
        near_threshold = abs(cosine_similarity - self.threshold) < settings.ECAPA_MARGIN_INCONCLUSIVE_BAND
        if poor_quality or near_threshold:
            reliability_status = "inconclusive"
        elif combined_warnings:
            reliability_status = "caution_quality"
        else:
            reliability_status = "reliable"

        is_inconclusive = reliability_status == "inconclusive"
        processing_time_ms = round((time.perf_counter() - started_at) * 1000.0, 2)
        why_bullets = _build_speaker_why_bullets(
            result=result_label,
            cosine_similarity=cosine_similarity,
            threshold=self.threshold,
            qual1=q1,
            qual2=q2,
            is_inconclusive=is_inconclusive,
            warnings=combined_warnings,
        )

        return {
            "result": result_label,
            "verified": is_same,
            "cosine_similarity": round(cosine_similarity, 6),
            "threshold": self.threshold,
            "score_interpretation": SPEAKER_SCORE_INTERPRETATION.format(threshold=self.threshold),
            "embedding_dimension": int(emb1.numel()),
            "processing_time_ms": processing_time_ms,
            "reliability_status": reliability_status,
            "is_inconclusive": is_inconclusive,
            "quality_warnings": [w.to_dict() for w in combined_warnings],
            "audio1_quality": q1.to_dict(),
            "audio2_quality": q2.to_dict(),
            "why_this_result": why_bullets,
            "model": {
                "name": self.model_name,
                "version": self.model_version,
                "checkpoint_revision": self.checkpoint_revision,
                "device": self.device,
                "license": "Apache-2.0",
                "pipeline_version": settings.ANALYSIS_PIPELINE_VERSION,
            },
            "audio1_metadata": {
                "filename": filename1,
                "source_format": prep1.source_format,
                "original_sample_rate": prep1.original_sample_rate,
                "processed_sample_rate": prep1.sample_rate,
                "original_channels": prep1.original_channels,
                "samples": prep1.original_samples,
                "duration_sec": round(prep1.duration_sec, 4),
                "rms_energy": round(rms1, 6),
            },
            "audio2_metadata": {
                "filename": filename2,
                "source_format": prep2.source_format,
                "original_sample_rate": prep2.original_sample_rate,
                "processed_sample_rate": prep2.sample_rate,
                "original_channels": prep2.original_channels,
                "samples": prep2.original_samples,
                "duration_sec": round(prep2.duration_sec, 4),
                "rms_energy": round(rms2, 6),
            },
            "limitations": SPEAKER_LIMITATIONS,
        }

    def verify_speakers(
        self,
        audio1_bytes: bytes,
        audio2_bytes: bytes,
        *,
        filename1: str | None = None,
        filename2: str | None = None,
        audio1_format: UploadAudioFormat = "auto",
        audio2_format: UploadAudioFormat = "auto",
        sample_rate1: int = TARGET_SAMPLE_RATE,
        channels1: int = 1,
        sample_rate2: int = TARGET_SAMPLE_RATE,
        channels2: int = 1,
    ) -> dict[str, Any]:
        """Compare two speech samples on CPU and verify whether they belong to the same speaker."""
        if self._model is None:
            detail = self._load_error or "ECAPA-TDNN speaker verification model is not loaded."
            raise EcapaLoadError(detail)

        started_at = time.perf_counter()

        prep1, rms1, qual1 = self._preprocess_for_speaker(
            audio1_bytes,
            label="Audio 1",
            audio_format=audio1_format,
            sample_rate=sample_rate1,
            channels=channels1,
        )
        prep2, rms2, qual2 = self._preprocess_for_speaker(
            audio2_bytes,
            label="Audio 2",
            audio_format=audio2_format,
            sample_rate=sample_rate2,
            channels=channels2,
        )
        result = self.verify_preprocessed(
            prep1,
            rms1,
            prep2,
            rms2,
            filename1=filename1,
            filename2=filename2,
            qual1=qual1,
            qual2=qual2,
        )
        result["processing_time_ms"] = round((time.perf_counter() - started_at) * 1000.0, 2)
        return result
