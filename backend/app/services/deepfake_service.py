"""AASIST deepfake detection inference service (baseline + multi-window + quality)."""

from __future__ import annotations

import math
import time
from typing import Any, Literal

import numpy as np
import torch

from app.config import settings
from app.models.aasist import AASISTModel, ModelLoadError, load_aasist_model
from app.utils.audio import (
    AASIST_TARGET_SAMPLES,
    AudioValidationError,
    PreprocessedAudio,
    TARGET_SAMPLE_RATE,
    UploadAudioFormat,
    compute_unique_window_coverage,
    preprocess_uploaded_audio,
    segment_aasist_windows,
)
from app.utils.window_evidence import support_weights
from app.utils.audio_quality import AudioQualityReport, assess_audio_quality

SCORE_INTERPRETATION = (
    "raw_score is the unnormalized bonafide (genuine) class logit (output[:, 1]) "
    "from AASIST's 2-class output layer [spoof_logit, bonafide_logit], matching the "
    "official clovaai/aasist evaluation convention. Higher positive values indicate "
    "stronger genuine speech evidence and lower/negative values indicate stronger spoof "
    "evidence. Classification uses the 2-class logit decision rule: 'genuine' when "
    "raw_score >= spoof_logit (logit_margin >= 0.0), otherwise 'spoof'. Because AASIST "
    "was trained with weighted cross-entropy ([0.1, 0.9]) and logits are uncalibrated, "
    "no calibrated confidence percentage is reported."
)

MODEL_LIMITATIONS = (
    "Pretrained on ASVspoof2019 Logical Access (LA, clean 16 kHz speech). "
    "While strong in-domain (0.83% EER on full benchmark; 96.55% accuracy on our held-out "
    "ASVspoof2019-LA sample), out-of-domain benchmarks show substantially higher error rates "
    "on telephony/codecs, noisy real-world audio, and newer voice cloning / neural TTS systems "
    "(e.g., 52.94% accuracy / 35.42% EER observed on held-out In-The-Wild clips). "
    "First-window (~4.04s) mode is retained as default because multi-window averaging increased "
    "out-of-domain false positives on genuine long English/Telugu recordings; use full-recording "
    "mode specifically when scanning longer audio (>4.04s) for late-onset spliced segments."
)


class DeepfakeInferenceError(RuntimeError):
    """Raised when AASIST inference fails or produces invalid outputs."""


def _build_detection_why_bullets(
    *,
    result: str,
    bonafide_logit: float,
    spoof_logit: float,
    logit_margin: float,
    analysis_mode: str,
    window_count: int,
    duration_sec: float,
    analyzed_duration_sec: float,
    coverage_ratio: float,
    was_padded: bool,
    was_trimmed: bool,
    quality: AudioQualityReport,
    is_inconclusive: bool,
) -> list[str]:
    bullets: list[str] = [
        (
            f"AASIST produced unnormalized bonafide logit {bonafide_logit:.4f} vs spoof logit "
            f"{spoof_logit:.4f} (margin {logit_margin:.4f}), classifying the recording as '{result}'."
        )
    ]

    if analysis_mode == "full_recording" and window_count > 1:
        bullets.append(
            f"Full-recording sequential scan evaluated {window_count} windows covering "
            f"{analyzed_duration_sec:.2f}s of {duration_sec:.2f}s ({coverage_ratio * 100:.1f}% coverage) "
            "using end-aligned final window framing."
        )
    elif was_trimmed:
        bullets.append(
            f"Baseline first-window mode analyzed the first {analyzed_duration_sec:.2f}s (64,600 samples) "
            f"of {duration_sec:.2f}s total ({coverage_ratio * 100:.1f}% coverage); content after ~4.04s "
            "was not scored in this baseline pass."
        )
    elif was_padded:
        bullets.append(
            f"Recording ({duration_sec:.2f}s) was shorter than 64,600 samples (~4.04s) and was "
            "repeat-tiled to match AASIST's fixed input window (100% unique clip coverage)."
        )
    else:
        bullets.append(
            f"Recording matched AASIST's {analyzed_duration_sec:.2f}s window (100% coverage)."
        )

    if is_inconclusive:
        bullets.append(
            f"Inconclusive. Review the evidence (|logit_margin|={abs(logit_margin):.4f}, "
            f"audio quality='{quality.overall_quality}'). Treat with extra caution."
        )

    active_pct = quality.speech_activity_ratio * 100.0
    snr_part = (
        f", estimated SNR ~{quality.estimated_snr_db:.1f} dB"
        if quality.estimated_snr_db is not None
        else ""
    )
    bullets.append(
        f"Measured signal health ({quality.overall_quality}): active speech {quality.active_speech_sec:.2f}s "
        f"({active_pct:.0f}%), RMS {quality.rms_energy:.4f} ({quality.rms_dbfs:.1f} dBFS){snr_part}. "
        "Signal quality never proves synthetic speech on its own."
    )
    for w in quality.warnings:
        if w.severity in ("warning", "critical"):
            bullets.append(f"Quality warning ({w.code}): {w.message}")

    bullets.append(
        "Raw logits are uncalibrated ASVspoof2019-LA outputs rather than a probability of fraud."
    )
    return bullets


class DeepfakeService:
    """Manages lifecycle and CPU inference for the pretrained AASIST model."""

    def __init__(
        self,
        *,
        checkpoint_path: str = settings.AASIST_CHECKPOINT_PATH,
        expected_sha256: str | None = (
            settings.AASIST_CHECKPOINT_SHA256 if settings.AASIST_VERIFY_CHECKSUM else None
        ),
        device: str = settings.AASIST_DEVICE,
        model_name: str = settings.AASIST_MODEL_NAME,
        model_version: str = settings.AASIST_MODEL_VERSION,
        checkpoint_revision: str = settings.AASIST_CHECKPOINT_REV,
    ) -> None:
        self.checkpoint_path = checkpoint_path
        self.expected_sha256 = expected_sha256
        self.device = device
        self.model_name = model_name
        self.model_version = model_version
        self.checkpoint_revision = checkpoint_revision
        self._model: AASISTModel | None = None
        self._load_error: str | None = None

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    @property
    def load_error(self) -> str | None:
        return self._load_error

    def load(self) -> None:
        """Load and verify the AASIST model once during application startup."""
        try:
            self._model = load_aasist_model(
                self.checkpoint_path,
                device=self.device,
                expected_sha256=self.expected_sha256,
            )
            self._load_error = None
        except ModelLoadError as exc:
            self._model = None
            self._load_error = str(exc)
            raise

    def unload(self) -> None:
        """Release model reference on application shutdown."""
        self._model = None

    def _score_window_array(self, window_waveform: np.ndarray) -> tuple[float, float, float]:
        """Run deterministic CPU forward pass on one 64,600-sample float32 array."""
        assert self._model is not None
        waveform_batch = np.ascontiguousarray(window_waveform[None, :], dtype=np.float32)
        try:
            input_tensor = torch.from_numpy(waveform_batch).to(self.device)
            self._model.eval()
            with torch.inference_mode():
                _, logits = self._model(input_tensor)
        except Exception as exc:
            raise DeepfakeInferenceError(f"AASIST inference failed: {exc}") from exc

        if logits.ndim != 2 or logits.shape != (1, 2):
            raise DeepfakeInferenceError(
                f"Unexpected AASIST output shape {tuple(logits.shape)}; expected (1, 2)."
            )
        spoof_logit = float(logits[0, 0].item())
        bonafide_logit = float(logits[0, 1].item())
        if not (math.isfinite(spoof_logit) and math.isfinite(bonafide_logit)):
            raise DeepfakeInferenceError("AASIST produced non-finite output logits.")
        return bonafide_logit, spoof_logit, bonafide_logit - spoof_logit

    def analyze_preprocessed(
        self,
        preprocessed: PreprocessedAudio,
        *,
        filename: str | None = None,
        analysis_mode: Literal["first_window", "full_recording"] = settings.AASIST_DEFAULT_MODE,
        quality_report: AudioQualityReport | None = None,
        evaluate_candidate: bool = False,
    ) -> dict[str, Any]:
        """Run deterministic AASIST CPU inference on already-preprocessed 16 kHz mono audio."""
        if self._model is None:
            detail = self._load_error or "AASIST model is not loaded."
            raise ModelLoadError(detail)

        if analysis_mode not in ("first_window", "full_recording"):
            raise AudioValidationError(
                f"Unsupported analysis_mode '{analysis_mode}'; expected 'first_window' or 'full_recording'."
            )

        started_at = time.perf_counter()
        quality = quality_report or assess_audio_quality(
            preprocessed.waveform, sample_rate=preprocessed.sample_rate
        )
        if quality.is_silent:
            raise AudioValidationError(
                f"Audio contains silence or no measurable speech energy (RMS={quality.rms_energy:.6f})."
            )

        evidence_warning = ""
        excluded = 0
        window_scores: list[dict[str, Any]] = []
        if analysis_mode == "full_recording" and preprocessed.original_samples > AASIST_TARGET_SAMPLES:
            windows = segment_aasist_windows(
                preprocessed.waveform,
                sample_rate=preprocessed.sample_rate,
                strategy="non_overlapping",
                tail_mode="end_aligned",
                max_windows=settings.AASIST_MAX_WINDOWS,
            )
            bonafides: list[float] = []
            spoofs: list[float] = []
            weights: list[float] = []
            for win in windows:
                b_log, s_log, m_val = self._score_window_array(win.waveform)
                bonafides.append(b_log)
                spoofs.append(s_log)
                weights.append(max(win.valid_fraction, 1e-3))
                window_scores.append(
                    {
                        "window_index": win.window_index,
                        "start_sec": win.start_sec,
                        "end_sec": win.end_sec,
                        "valid_samples": win.valid_samples,
                        "valid_fraction": win.valid_fraction,
                        "was_padded": win.was_padded,
                        "raw_score": round(b_log, 6),
                        "spoof_logit": round(s_log, 6),
                        "logit_margin": round(m_val, 6),
                        "result": "genuine" if m_val >= 0.0 else "spoof",
                    }
                )
            # Offline evaluation only. HTTP callers keep the original policy.
            if evaluate_candidate:
                usable = []
                for i, win in enumerate(windows):
                    q = assess_audio_quality(win.waveform, sample_rate=preprocessed.sample_rate)
                    if not (q.is_silent or q.has_insufficient_speech or q.overall_quality == "poor"):
                        usable.append(i)
                excluded = len(windows) - len(usable)
                if not usable:
                    # Keep raw scores for diagnostics only.
                    evidence_warning = "No window has enough usable speech."
                else:
                    support = support_weights([(windows[i].start_sample, windows[i].end_sample)
                                               for i in usable])
                    weights = [0.0] * len(windows)
                    for i, weight in zip(usable, support):
                        weights[i] = weight
                    margins = [bonafides[i] - spoofs[i] for i in usable]
                    band = settings.AASIST_MARGIN_INCONCLUSIVE_BAND
                    if min(margins) < -band and max(margins) > band:
                        evidence_warning = "Different windows support opposing predictions."
                    elif sum(support) < preprocessed.original_samples / 2:
                        evidence_warning = "Less than half of the recording has usable windows."
            w_arr = np.asarray(weights, dtype=np.float64)
            bonafide_logit = float(np.average(np.asarray(bonafides, dtype=np.float64), weights=w_arr))
            spoof_logit = float(np.average(np.asarray(spoofs, dtype=np.float64), weights=w_arr))
            logit_margin = bonafide_logit - spoof_logit
            analyzed_samples, coverage_ratio = compute_unique_window_coverage(
                windows, preprocessed.original_samples
            )
            window_count = len(windows)
            aggregation_method = ("sample_support_quality_v1" if evaluate_candidate
                                  else "weighted_mean_logits_nonoverlap_end_aligned")
            effective_was_trimmed = analyzed_samples < preprocessed.original_samples
            effective_was_padded = preprocessed.was_padded
        else:
            if preprocessed.aasist_input is None:
                raise DeepfakeInferenceError(
                    "Preprocessed audio is missing the 64,600-sample AASIST window."
                )
            bonafide_logit, spoof_logit, logit_margin = self._score_window_array(
                preprocessed.aasist_input
            )
            analyzed_samples = min(preprocessed.original_samples, AASIST_TARGET_SAMPLES)
            coverage_ratio = (
                min(1.0, analyzed_samples / float(preprocessed.original_samples))
                if preprocessed.original_samples > 0
                else 0.0
            )
            window_count = 1
            aggregation_method = "first_window"
            effective_was_trimmed = preprocessed.was_trimmed
            effective_was_padded = preprocessed.was_padded
            window_scores.append(
                {
                    "window_index": 0,
                    "start_sec": 0.0,
                    "end_sec": round(analyzed_samples / float(TARGET_SAMPLE_RATE), 4),
                    "valid_samples": analyzed_samples,
                    "valid_fraction": round(analyzed_samples / float(AASIST_TARGET_SAMPLES), 4),
                    "was_padded": preprocessed.was_padded,
                    "raw_score": round(bonafide_logit, 6),
                    "spoof_logit": round(spoof_logit, 6),
                    "logit_margin": round(logit_margin, 6),
                    "result": "genuine" if logit_margin >= 0.0 else "spoof",
                }
            )

        classification = "genuine" if logit_margin >= 0.0 else "spoof"
        analyzed_duration_sec = round(analyzed_samples / float(TARGET_SAMPLE_RATE), 4)
        coverage_ratio = round(coverage_ratio, 4)

        poor_quality = quality.overall_quality == "poor" or quality.has_insufficient_speech
        low_margin = abs(logit_margin) < settings.AASIST_MARGIN_INCONCLUSIVE_BAND
        is_inconclusive = bool(poor_quality or low_margin or evidence_warning)

        if is_inconclusive:
            rule_risk = {
                "level": "inconclusive",
                "label": "Inconclusive — Review recording",
                "basis": evidence_warning or (
                    "Poor signal quality or insufficient speech."
                    if poor_quality else "The model scores are too close to distinguish reliably."
                ),
            }
        elif classification == "spoof":
            rule_risk = {
                "level": "high",
                "label": "High Risk — Rule-Based Flag",
                "basis": "AASIST raw spoof prediction. Not a calibrated probability of fraud.",
            }
        else:
            rule_risk = {
                "level": "low",
                "label": "Low Apparent Risk — Rule-Based",
                "basis": (
                    "Rule-based label mapped from AASIST raw genuine prediction under acceptable "
                    "signal quality; still subject to ASVspoof2019-LA domain limits."
                ),
            }

        processing_time_ms = round((time.perf_counter() - started_at) * 1000.0, 2)
        why_bullets = _build_detection_why_bullets(
            result=classification,
            bonafide_logit=bonafide_logit,
            spoof_logit=spoof_logit,
            logit_margin=logit_margin,
            analysis_mode=analysis_mode,
            window_count=window_count,
            duration_sec=preprocessed.duration_sec,
            analyzed_duration_sec=analyzed_duration_sec,
            coverage_ratio=coverage_ratio,
            was_padded=effective_was_padded,
            was_trimmed=effective_was_trimmed,
            quality=quality,
            is_inconclusive=is_inconclusive,
        )

        if excluded:
            why_bullets.append(f"{excluded} windows failed signal quality checks.")
        if evidence_warning:
            why_bullets.insert(0, evidence_warning)

        return {
            "result": classification,
            "raw_score": round(bonafide_logit, 6),
            "spoof_logit": round(spoof_logit, 6),
            "logit_margin": round(logit_margin, 6),
            "score_interpretation": SCORE_INTERPRETATION,
            "processing_time_ms": processing_time_ms,
            "analysis_mode": analysis_mode,
            "aggregation_method": aggregation_method,
            "window_count": window_count,
            "analyzed_duration_sec": analyzed_duration_sec,
            "coverage_ratio": coverage_ratio,
            "window_scores": window_scores,
            "is_inconclusive": is_inconclusive,
            "rule_based_risk": rule_risk,
            "audio_quality": quality.to_dict(),
            "why_this_result": why_bullets,
            "model": {
                "name": self.model_name,
                "version": self.model_version,
                "checkpoint_revision": self.checkpoint_revision,
                "device": self.device,
                "input_window_samples": AASIST_TARGET_SAMPLES,
                "pipeline_version": settings.ANALYSIS_PIPELINE_VERSION,
            },
            "audio_metadata": {
                "filename": filename,
                "source_format": preprocessed.source_format,
                "original_sample_rate": preprocessed.original_sample_rate,
                "processed_sample_rate": preprocessed.sample_rate,
                "original_channels": preprocessed.original_channels,
                "original_samples": preprocessed.original_samples,
                "duration_sec": round(preprocessed.duration_sec, 4),
                "was_padded": effective_was_padded,
                "was_trimmed": effective_was_trimmed,
                "analyzed_samples": analyzed_samples,
                "analyzed_duration_sec": analyzed_duration_sec,
                "coverage_ratio": coverage_ratio,
                "window_count": window_count,
            },
            "limitations": MODEL_LIMITATIONS,
        }

    def analyze_audio_bytes(
        self,
        audio_bytes: bytes,
        *,
        filename: str | None = None,
        audio_format: UploadAudioFormat = "auto",
        sample_rate: int = TARGET_SAMPLE_RATE,
        channels: int = 1,
        analysis_mode: Literal["first_window", "full_recording"] = settings.AASIST_DEFAULT_MODE,
    ) -> dict[str, Any]:
        """Preprocess audio bytes, assess quality, and run deterministic AASIST CPU inference."""
        if self._model is None:
            detail = self._load_error or "AASIST model is not loaded."
            raise ModelLoadError(detail)

        started_at = time.perf_counter()

        preprocessed = preprocess_uploaded_audio(
            audio_bytes,
            audio_format=audio_format,
            sample_rate=sample_rate,
            channels=channels,
            target_sample_rate=TARGET_SAMPLE_RATE,
            target_samples=AASIST_TARGET_SAMPLES,
            pad_mode="repeat",
            include_aasist_window=(analysis_mode == "first_window"),
        )
        # Ensure fallback first window exists if short clip enters full_recording branch
        if preprocessed.aasist_input is None and preprocessed.original_samples <= AASIST_TARGET_SAMPLES:
            preprocessed = preprocess_uploaded_audio(
                audio_bytes,
                audio_format=audio_format,
                sample_rate=sample_rate,
                channels=channels,
                target_sample_rate=TARGET_SAMPLE_RATE,
                target_samples=AASIST_TARGET_SAMPLES,
                pad_mode="repeat",
                include_aasist_window=True,
            )

        result = self.analyze_preprocessed(
            preprocessed,
            filename=filename,
            analysis_mode=analysis_mode,
        )
        result["processing_time_ms"] = round((time.perf_counter() - started_at) * 1000.0, 2)
        return result
