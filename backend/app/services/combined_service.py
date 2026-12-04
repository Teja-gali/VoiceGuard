"""Combined AASIST deepfake detection + ECAPA-TDNN speaker verification service."""

from __future__ import annotations

import math
import time
from typing import Any, Literal

from app.config import settings
from app.models.aasist import ModelLoadError
from app.models.ecapa import EcapaLoadError
from app.services.deepfake_service import (
    MODEL_LIMITATIONS as AASIST_LIMITATIONS,
    DeepfakeInferenceError,
    DeepfakeService,
)
from app.services.speaker_service import (
    SPEAKER_LIMITATIONS,
    SpeakerService,
    SpeakerVerificationError,
)
from app.utils.audio import (
    AASIST_TARGET_SAMPLES,
    AudioValidationError,
    PreprocessedAudio,
    TARGET_SAMPLE_RATE,
    UploadAudioFormat,
    compute_rms_energy,
    preprocess_uploaded_audio,
)
from app.utils.audio_quality import AudioQualityReport, QualityWarning, assess_audio_quality

COMBINED_LIMITATIONS = (
    f"AASIST evaluates the first {AASIST_TARGET_SAMPLES:,} samples "
    f"(~{AASIST_TARGET_SAMPLES / TARGET_SAMPLE_RATE:.2f}s at 16 kHz) by default, "
    "or sequential non-overlapping 64,600-sample windows up to 120s when full_recording mode is selected. "
    "ECAPA-TDNN embeds full 16 kHz mono recordings. "
    f"AASIST Domain Limits: {AASIST_LIMITATIONS} "
    f"ECAPA-TDNN Domain Limits: {SPEAKER_LIMITATIONS} "
    "Combined Rule Disclaimer: combined_assessment is a deterministic rule-based synthesis of "
    "uncalibrated model outputs and signal quality checks, not a calibrated probability or legal proof."
)


def evaluate_combined_assessment(
    *,
    reference_result: Literal["genuine", "spoof"],
    suspected_result: Literal["genuine", "spoof"],
    speaker_result: Literal["same_speaker", "different_speaker"],
    reference_margin: float | None = None,
    suspected_margin: float | None = None,
    cosine_similarity: float | None = None,
    threshold: float = settings.ECAPA_SIMILARITY_THRESHOLD,
    ref_quality: AudioQualityReport | None = None,
    susp_quality: AudioQualityReport | None = None,
) -> dict[str, Any]:
    """Deterministic rule-based decision engine over AASIST, ECAPA, and signal quality.

    Keeps neural predictions strictly separate from rule-based risk interpretation and
    withholds trusted verification verdicts whenever reference is spoofed or audio
    quality / active speech is poor.
    """
    ref_poor = bool(
        ref_quality is not None
        and (ref_quality.overall_quality == "poor" or ref_quality.has_insufficient_speech)
    )
    susp_poor = bool(
        susp_quality is not None
        and (susp_quality.overall_quality == "poor" or susp_quality.has_insufficient_speech)
    )
    poor_quality_any = ref_poor or susp_poor

    borderline_ref = (
        reference_margin is not None
        and abs(reference_margin) < settings.AASIST_MARGIN_INCONCLUSIVE_BAND
    )
    borderline_susp = (
        suspected_margin is not None
        and abs(suspected_margin) < settings.AASIST_MARGIN_INCONCLUSIVE_BAND
    )
    borderline_spk = (
        cosine_similarity is not None
        and abs(cosine_similarity - threshold) < settings.ECAPA_MARGIN_INCONCLUSIVE_BAND
    )
    borderline_any = borderline_ref or borderline_susp or borderline_spk

    if reference_result == "spoof":
        return {
            "reference_reliable": False,
            "reference_reliability_warning": (
                "Reference audio was flagged as 'spoof' by AASIST. A trusted identity verification "
                "conclusion cannot be made because the reference voiceprint itself may be synthetic "
                "or tampered."
            ),
            "identity_conclusion_trusted": False,
            "is_inconclusive": True,
            "reliability_status": "untrusted_reference",
            "assessment_code": "unreliable_reference",
            "risk_level": "untrusted_reference",
            "combined_assessment": "Reference Audio Unreliable (Spoof Flagged) — Identity Conclusion Withheld",
            "explanation": (
                f"Rule-based assessment withheld identity trust: AASIST predicted the reference "
                f"recording as 'spoof' (and the suspected recording as '{suspected_result}'). "
                f"Although ECAPA-TDNN returned raw prediction '{speaker_result}', speaker matching "
                "cannot be trusted against a potentially spoofed reference sample."
            ),
        }

    # Reference predicted genuine, but poor audio quality / insufficient speech blocks trusted match
    if suspected_result == "genuine" and speaker_result == "same_speaker" and poor_quality_any:
        return {
            "reference_reliable": True,
            "reference_reliability_warning": (
                "Audio quality or active speech on one or both recordings is poor; identity conclusion "
                "cannot be treated as reliably verified solely from cosine similarity >= threshold."
            ),
            "identity_conclusion_trusted": False,
            "is_inconclusive": True,
            "reliability_status": "inconclusive",
            "assessment_code": "inconclusive_quality",
            "risk_level": "medium",
            "combined_assessment": "Inconclusive — Poor Audio Quality or Insufficient Speech",
            "explanation": (
                "Rule-based assessment withheld verified speaker trust: although AASIST predicted "
                "both recordings as 'genuine' and ECAPA-TDNN exceeded the cosine threshold, signal "
                "quality warnings (short clip, insufficient speech, noise, or clipping) make the "
                "result inconclusive. Upload clearer 3-10s speech."
            ),
        }

    # Reference recording predicted genuine
    if suspected_result == "genuine" and speaker_result == "same_speaker":
        has_fair_caution = bool(
            (ref_quality is not None and ref_quality.overall_quality == "fair")
            or (susp_quality is not None and susp_quality.overall_quality == "fair")
        )
        reliability_status = (
            "inconclusive"
            if borderline_any
            else ("caution_quality" if has_fair_caution else "reliable")
        )
        return {
            "reference_reliable": True,
            "reference_reliability_warning": None,
            "identity_conclusion_trusted": True,
            "is_inconclusive": borderline_any,
            "reliability_status": reliability_status,
            "assessment_code": "low_apparent_risk",
            "risk_level": "low",
            "combined_assessment": (
                "Low Apparent Risk — Genuine & Same Speaker (Borderline Margin)"
                if borderline_any
                else "Low Apparent Risk — Genuine & Same Speaker"
            ),
            "explanation": (
                "Rule-based assessment: AASIST predicted both the reference and suspected recordings "
                "as 'genuine', and ECAPA-TDNN classified them as 'same_speaker'. Note that both "
                "models have out-of-domain limits and this result is not a cryptographic guarantee."
                + (
                    " Caution: one or more raw scores sit near the decision boundary."
                    if borderline_any
                    else ""
                )
            ),
        }

    if suspected_result == "genuine" and speaker_result == "different_speaker":
        return {
            "reference_reliable": True,
            "reference_reliability_warning": None,
            "identity_conclusion_trusted": True,
            "is_inconclusive": poor_quality_any or borderline_any,
            "reliability_status": "inconclusive" if (poor_quality_any or borderline_any) else "reliable",
            "assessment_code": "speaker_mismatch",
            "risk_level": "medium",
            "combined_assessment": "Speaker Mismatch — Genuine Speech from Different Speakers",
            "explanation": (
                "Rule-based assessment: AASIST predicted both recordings as 'genuine', indicating no "
                "detected ASVspoof2019-style synthesis artifacts, but ECAPA-TDNN classified the pair "
                "as 'different_speaker' below the cosine similarity threshold."
                + (
                    " Poor audio quality or background noise may increase false rejections."
                    if poor_quality_any
                    else ""
                )
            ),
        }

    if suspected_result == "spoof" and speaker_result == "same_speaker":
        return {
            "reference_reliable": True,
            "reference_reliability_warning": None,
            "identity_conclusion_trusted": True,
            "is_inconclusive": borderline_any,
            "reliability_status": "inconclusive" if borderline_any else "reliable",
            "assessment_code": "possible_voice_cloning",
            "risk_level": "high",
            "combined_assessment": "High Risk — Possible Voice Cloning",
            "explanation": (
                "Rule-based assessment: Reference audio was predicted 'genuine', while the suspected "
                "audio was flagged as 'spoof' by AASIST yet matched 'same_speaker' vocal identity "
                "under ECAPA-TDNN — consistent with voice cloning targeting the reference speaker."
            ),
        }

    # suspected_result == "spoof" and speaker_result == "different_speaker"
    return {
        "reference_reliable": True,
        "reference_reliability_warning": None,
        "identity_conclusion_trusted": True,
        "is_inconclusive": borderline_any,
        "reliability_status": "inconclusive" if borderline_any else "reliable",
        "assessment_code": "suspected_synthetic_audio",
        "risk_level": "high",
        "combined_assessment": "High Risk — Suspected Synthetic Audio",
        "explanation": (
            "Rule-based assessment: Reference audio was predicted 'genuine', while the suspected "
            "audio was flagged as 'spoof' by AASIST and classified as 'different_speaker' by "
            "ECAPA-TDNN."
        ),
    }


def _build_window_note(aasist_res: dict[str, Any], prep: PreprocessedAudio) -> str:
    mode = aasist_res.get("analysis_mode", "first_window")
    win_cnt = int(aasist_res.get("window_count", 1))
    analyzed_samples = int(
        aasist_res.get("audio_metadata", {}).get("analyzed_samples")
        or min(prep.original_samples, AASIST_TARGET_SAMPLES)
    )
    analyzed_sec = analyzed_samples / float(TARGET_SAMPLE_RATE)
    coverage_pct = (
        float(aasist_res.get("coverage_ratio", analyzed_samples / max(prep.original_samples, 1)))
        * 100.0
    )

    if mode == "full_recording" and win_cnt > 1:
        return (
            f"AASIST full-recording sequential scan scored {win_cnt} windows covering "
            f"{analyzed_sec:.2f}s of {prep.duration_sec:.2f}s ({coverage_pct:.1f}% coverage)."
        )
    if prep.was_trimmed:
        return (
            f"AASIST baseline scored only the first {AASIST_TARGET_SAMPLES:,} samples "
            f"({analyzed_sec:.2f}s of {prep.duration_sec:.2f}s, {coverage_pct:.1f}% coverage)."
        )
    if prep.was_padded:
        return (
            f"Recording ({prep.duration_sec:.2f}s / {prep.original_samples:,} samples) was "
            f"repeat-tiled to AASIST's {AASIST_TARGET_SAMPLES:,}-sample window (100% clip coverage)."
        )
    return f"Exact {AASIST_TARGET_SAMPLES:,}-sample ({analyzed_sec:.2f}s) AASIST window scored."


def _build_combined_audio_metadata(
    aasist_res: dict[str, Any],
    prep: PreprocessedAudio,
    rms: float,
    filename: str | None,
) -> dict[str, Any]:
    meta = aasist_res.get("audio_metadata") or {}
    analyzed_samples = int(meta.get("analyzed_samples") or min(prep.original_samples, AASIST_TARGET_SAMPLES))
    analyzed_dur = float(
        aasist_res.get("analyzed_duration_sec")
        or round(analyzed_samples / float(TARGET_SAMPLE_RATE), 4)
    )
    coverage_ratio = float(
        aasist_res.get("coverage_ratio")
        or (min(1.0, analyzed_samples / float(prep.original_samples)) if prep.original_samples > 0 else 0.0)
    )
    return {
        "filename": filename,
        "source_format": prep.source_format,
        "original_sample_rate": prep.original_sample_rate,
        "processed_sample_rate": prep.sample_rate,
        "original_channels": prep.original_channels,
        "total_samples": prep.original_samples,
        "total_duration_sec": round(prep.duration_sec, 4),
        "aasist_analyzed_samples": analyzed_samples,
        "aasist_analyzed_duration_sec": round(analyzed_dur, 4),
        "coverage_ratio": round(coverage_ratio, 4),
        "window_count": int(aasist_res.get("window_count", 1)),
        "was_padded": bool(meta.get("was_padded", prep.was_padded)),
        "was_trimmed": bool(meta.get("was_trimmed", prep.was_trimmed)),
        "rms_energy": round(rms, 6),
    }


def _build_authenticity_block(aasist_res: dict[str, Any], prep: PreprocessedAudio) -> dict[str, Any]:
    meta = aasist_res.get("audio_metadata") or {}
    analyzed_samples = int(meta.get("analyzed_samples") or min(prep.original_samples, AASIST_TARGET_SAMPLES))
    analyzed_dur = float(
        aasist_res.get("analyzed_duration_sec")
        or round(analyzed_samples / float(TARGET_SAMPLE_RATE), 4)
    )
    return {
        "result": aasist_res["result"],
        "raw_score": aasist_res["raw_score"],
        "spoof_logit": aasist_res["spoof_logit"],
        "logit_margin": aasist_res["logit_margin"],
        "score_interpretation": aasist_res["score_interpretation"],
        "processing_time_ms": aasist_res["processing_time_ms"],
        "analysis_mode": aasist_res.get("analysis_mode", "first_window"),
        "aggregation_method": aasist_res.get("aggregation_method", "first_window"),
        "window_count": int(aasist_res.get("window_count", 1)),
        "coverage_ratio": float(
            aasist_res.get("coverage_ratio")
            or (min(1.0, analyzed_samples / float(prep.original_samples)) if prep.original_samples > 0 else 0.0)
        ),
        "aasist_analyzed_samples": analyzed_samples,
        "aasist_analyzed_duration_sec": round(analyzed_dur, 4),
        "was_padded": bool(meta.get("was_padded", prep.was_padded)),
        "was_trimmed": bool(meta.get("was_trimmed", prep.was_trimmed)),
        "window_note": _build_window_note(aasist_res, prep),
        "is_inconclusive": bool(aasist_res.get("is_inconclusive", False)),
        "window_scores": list(aasist_res.get("window_scores") or []),
    }


class CombinedService:
    """Orchestrates single-pass preprocessing + sequential CPU AASIST and ECAPA inference."""

    def __init__(self, deepfake_service: DeepfakeService, speaker_service: SpeakerService) -> None:
        self.deepfake_service = deepfake_service
        self.speaker_service = speaker_service

    def _ensure_models_ready(self) -> None:
        if not self.deepfake_service.is_loaded:
            detail = self.deepfake_service.load_error or "AASIST deepfake detection model is unavailable."
            raise ModelLoadError(detail)
        if not self.speaker_service.is_loaded:
            detail = self.speaker_service.load_error or "ECAPA-TDNN speaker verification model is unavailable."
            raise EcapaLoadError(detail)

    def _preprocess_once(
        self,
        audio_bytes: bytes,
        *,
        label: str,
        audio_format: UploadAudioFormat,
        sample_rate: int,
        channels: int,
    ) -> tuple[PreprocessedAudio, float, AudioQualityReport]:
        """Decode, mono-convert, resample, check silence/quality, and prepare AASIST + ECAPA inputs."""
        try:
            prep = preprocess_uploaded_audio(
                audio_bytes,
                audio_format=audio_format,
                sample_rate=sample_rate,
                channels=channels,
                target_sample_rate=TARGET_SAMPLE_RATE,
                target_samples=AASIST_TARGET_SAMPLES,
                pad_mode="repeat",
                min_duration_sec=self.speaker_service.min_duration_sec,
                include_aasist_window=True,
            )
        except AudioValidationError as exc:
            raise AudioValidationError(f"{label}: {exc}") from exc

        rms = compute_rms_energy(prep.waveform)
        if not math.isfinite(rms) or rms < self.speaker_service.min_rms_energy:
            raise AudioValidationError(
                f"{label}: Audio contains silence or insufficient speech energy "
                f"(RMS={rms:.6f}, minimum required={self.speaker_service.min_rms_energy:.6f})."
            )
        quality = assess_audio_quality(prep.waveform, sample_rate=prep.sample_rate)
        return prep, rms, quality

    def analyze_combined(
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
        analysis_mode: Literal["first_window", "full_recording"] = settings.AASIST_DEFAULT_MODE,
    ) -> dict[str, Any]:
        """Run combined AASIST (ref + suspected) and ECAPA verification sequentially on CPU."""
        self._ensure_models_ready()
        if analysis_mode not in ("first_window", "full_recording"):
            raise AudioValidationError(
                f"Unsupported analysis_mode '{analysis_mode}'; expected 'first_window' or 'full_recording'."
            )
        total_start = time.perf_counter()

        prep1, rms1, qual1 = self._preprocess_once(
            audio1_bytes,
            label="Reference Audio",
            audio_format=audio1_format,
            sample_rate=sample_rate1,
            channels=channels1,
        )
        prep2, rms2, qual2 = self._preprocess_once(
            audio2_bytes,
            label="Suspected Audio",
            audio_format=audio2_format,
            sample_rate=sample_rate2,
            channels=channels2,
        )

        # Sequential CPU inference with explicit failure context
        try:
            ref_aasist = self.deepfake_service.analyze_preprocessed(
                prep1,
                filename=filename1,
                analysis_mode=analysis_mode,
                quality_report=qual1,
            )
        except TypeError:
            # Backward compatibility with simplified test mocks
            ref_aasist = self.deepfake_service.analyze_preprocessed(prep1, filename=filename1)
        except (DeepfakeInferenceError, ModelLoadError):
            raise
        except Exception as exc:
            raise DeepfakeInferenceError(f"Reference AASIST stage failed: {exc}") from exc

        try:
            susp_aasist = self.deepfake_service.analyze_preprocessed(
                prep2,
                filename=filename2,
                analysis_mode=analysis_mode,
                quality_report=qual2,
            )
        except TypeError:
            susp_aasist = self.deepfake_service.analyze_preprocessed(prep2, filename=filename2)
        except (DeepfakeInferenceError, ModelLoadError):
            raise
        except Exception as exc:
            raise DeepfakeInferenceError(f"Suspected AASIST stage failed: {exc}") from exc

        try:
            ecapa_res = self.speaker_service.verify_preprocessed(
                prep1,
                rms1,
                prep2,
                rms2,
                filename1=filename1,
                filename2=filename2,
                qual1=qual1,
                qual2=qual2,
            )
        except TypeError:
            ecapa_res = self.speaker_service.verify_preprocessed(
                prep1,
                rms1,
                prep2,
                rms2,
                filename1=filename1,
                filename2=filename2,
            )
        except (SpeakerVerificationError, EcapaLoadError):
            raise
        except Exception as exc:
            raise SpeakerVerificationError(f"ECAPA speaker verification stage failed: {exc}") from exc

        assessment = evaluate_combined_assessment(
            reference_result=ref_aasist["result"],
            suspected_result=susp_aasist["result"],
            speaker_result=ecapa_res["result"],
            reference_margin=ref_aasist.get("logit_margin"),
            suspected_margin=susp_aasist.get("logit_margin"),
            cosine_similarity=ecapa_res.get("cosine_similarity"),
            threshold=float(ecapa_res.get("threshold", settings.ECAPA_SIMILARITY_THRESHOLD)),
            ref_quality=qual1,
            susp_quality=qual2,
        )

        combined_warnings: list[QualityWarning] = [
            QualityWarning(code=f"REF_{w.code}", severity=w.severity, message=f"Reference: {w.message}")
            for w in qual1.warnings
            if w.severity in ("warning", "critical")
        ] + [
            QualityWarning(code=f"SUSP_{w.code}", severity=w.severity, message=f"Suspected: {w.message}")
            for w in qual2.warnings
            if w.severity in ("warning", "critical")
        ]

        ref_block = _build_authenticity_block(ref_aasist, prep1)
        susp_block = _build_authenticity_block(susp_aasist, prep2)
        why_bullets = [
            (
                f"Reference AASIST scored bonafide {ref_aasist['raw_score']:.4f} vs spoof "
                f"{ref_aasist['spoof_logit']:.4f} ('{ref_aasist['result']}'; {ref_block['window_note']})"
            ),
            (
                f"Suspected AASIST scored bonafide {susp_aasist['raw_score']:.4f} vs spoof "
                f"{susp_aasist['spoof_logit']:.4f} ('{susp_aasist['result']}'; {susp_block['window_note']})"
            ),
            (
                f"ECAPA-TDNN cosine similarity is {ecapa_res['cosine_similarity']:.4f} vs threshold "
                f"{ecapa_res['threshold']:.2f} (prediction: '{ecapa_res['result']}')."
            ),
            assessment["explanation"],
        ]
        for w in combined_warnings:
            why_bullets.append(f"Quality warning ({w.code}): {w.message}")

        total_ms = round((time.perf_counter() - total_start) * 1000.0, 2)

        return {
            "reference_authenticity": ref_block,
            "suspected_authenticity": susp_block,
            "speaker_verification": {
                "result": ecapa_res["result"],
                "verified": ecapa_res["verified"],
                "cosine_similarity": ecapa_res["cosine_similarity"],
                "threshold": ecapa_res["threshold"],
                "score_interpretation": ecapa_res["score_interpretation"],
                "embedding_dimension": ecapa_res["embedding_dimension"],
                "processing_time_ms": ecapa_res["processing_time_ms"],
                "reliability_status": ecapa_res.get("reliability_status", "reliable"),
                "is_inconclusive": bool(ecapa_res.get("is_inconclusive", False)),
            },
            **assessment,
            "quality_warnings": [w.to_dict() for w in combined_warnings],
            "audio1_quality": qual1.to_dict(),
            "audio2_quality": qual2.to_dict(),
            "why_this_result": why_bullets,
            "assessment_basis": "rule_based_combination_of_model_predictions",
            "processing_times_ms": {
                "reference_aasist_ms": ref_aasist["processing_time_ms"],
                "suspected_aasist_ms": susp_aasist["processing_time_ms"],
                "ecapa_verification_ms": ecapa_res["processing_time_ms"],
                "total_ms": total_ms,
            },
            "audio1_metadata": _build_combined_audio_metadata(ref_aasist, prep1, rms1, filename1),
            "audio2_metadata": _build_combined_audio_metadata(susp_aasist, prep2, rms2, filename2),
            "models": {
                "aasist": ref_aasist["model"],
                "ecapa": ecapa_res["model"],
                "pipeline_version": settings.ANALYSIS_PIPELINE_VERSION,
            },
            "limitations": COMBINED_LIMITATIONS,
        }
