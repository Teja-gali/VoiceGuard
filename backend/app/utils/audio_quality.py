"""Lightweight CPU-compatible pre-inference audio quality assessment for VoiceGuard.

Evaluates signal conditions that can degrade AASIST or ECAPA-TDNN reliability:
- Recording duration & AASIST window coverage
- Near-total silence vs active speech presence
- Frame-level speech activity & active speech duration
- Sample clipping ratio
- Estimated noise floor and active-speech-to-noise ratio (SNR dB)
- Overall signal RMS energy & dBFS

Important policy: Acoustic quality measurements describe recording signal health
only and are NEVER treated as proof of AI-generated speech.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass
from typing import Literal

import numpy as np

from app.utils.audio import AASIST_TARGET_SAMPLES, TARGET_SAMPLE_RATE, compute_rms_energy

QualityGrade = Literal["good", "fair", "poor"]
WarningSeverity = Literal["info", "warning", "critical"]

SILENCE_RMS_THRESHOLD = 1e-4
LOW_ENERGY_RMS_THRESHOLD = 0.01
CLIPPING_AMPLITUDE_THRESHOLD = 0.985
CLIPPING_RATIO_WARNING_THRESHOLD = 0.003
SHORT_CLIP_WARNING_SEC = 2.0
INSUFFICIENT_SPEECH_ACTIVITY_RATIO = 0.15
INSUFFICIENT_ACTIVE_SPEECH_SEC = 0.60
LOW_SNR_WARNING_DB = 12.0
NOISE_FLOOR_WARNING_RMS = 0.008
FRAME_DURATION_MS = 20
FRAME_HOP_MS = 10


@dataclass(frozen=True)
class QualityWarning:
    """Structured pre-inference signal quality warning."""

    code: str
    severity: WarningSeverity
    message: str

    def to_dict(self) -> dict[str, str]:
        return asdict(self)


@dataclass(frozen=True)
class AudioQualityReport:
    """Complete lightweight pre-inference audio quality summary."""

    overall_quality: QualityGrade
    reliability_impact: str
    duration_sec: float
    active_speech_sec: float
    speech_activity_ratio: float
    rms_energy: float
    rms_dbfs: float
    peak_amplitude: float
    clipping_ratio: float
    clipped_samples: int
    estimated_snr_db: float | None
    noise_floor_rms: float
    is_silent: bool
    has_insufficient_speech: bool
    has_low_energy: bool
    has_excessive_clipping: bool
    has_high_noise: bool
    is_short_duration: bool
    warnings: tuple[QualityWarning, ...]
    quality_note: str

    def to_dict(self) -> dict[str, object]:
        return {
            "overall_quality": self.overall_quality,
            "reliability_impact": self.reliability_impact,
            "duration_sec": self.duration_sec,
            "active_speech_sec": self.active_speech_sec,
            "speech_activity_ratio": self.speech_activity_ratio,
            "rms_energy": self.rms_energy,
            "rms_dbfs": self.rms_dbfs,
            "peak_amplitude": self.peak_amplitude,
            "clipping_ratio": self.clipping_ratio,
            "clipped_samples": self.clipped_samples,
            "estimated_snr_db": self.estimated_snr_db,
            "noise_floor_rms": self.noise_floor_rms,
            "is_silent": self.is_silent,
            "has_insufficient_speech": self.has_insufficient_speech,
            "has_low_energy": self.has_low_energy,
            "has_excessive_clipping": self.has_excessive_clipping,
            "has_high_noise": self.has_high_noise,
            "is_short_duration": self.is_short_duration,
            "warnings": [w.to_dict() for w in self.warnings],
            "quality_note": self.quality_note,
        }


def _compute_frame_rms_and_flatness(
    arr: np.ndarray,
    *,
    sample_rate: int = TARGET_SAMPLE_RATE,
) -> tuple[np.ndarray, float]:
    """Compute 20ms sliding-frame RMS values and broadband noise flatness of quiet frames."""
    frame_len = max(16, int(round(sample_rate * FRAME_DURATION_MS / 1000.0)))
    hop_len = max(8, int(round(sample_rate * FRAME_HOP_MS / 1000.0)))

    if arr.size < frame_len:
        pad = np.pad(arr, (0, frame_len - arr.size), mode="constant")
        frames = pad[None, :]
    else:
        n_frames = 1 + (arr.size - frame_len) // hop_len
        idx = np.arange(frame_len)[None, :] + (np.arange(n_frames) * hop_len)[:, None]
        frames = arr[idx]

    frame_rms = np.sqrt(np.mean(np.square(frames.astype(np.float64)), axis=1))

    # Measure spectral flatness of the lowest-energy 15% frames to tell broadband
    # background noise apart from continuous uninterrupted harmonic audio.
    k_quiet = max(1, int(math.ceil(0.15 * len(frame_rms))))
    quiet_indices = np.argsort(frame_rms)[:k_quiet]
    quiet_frames = frames[quiet_indices]
    window = np.hanning(frame_len)[None, :]
    mag = np.abs(np.fft.rfft(quiet_frames * window, axis=1)) + 1e-10
    power = np.square(mag)
    # Exclude DC bin from spectral flatness check
    if power.shape[1] > 2:
        power_ac = power[:, 1:]
        geom_mean = np.exp(np.mean(np.log(power_ac), axis=1))
        arith_mean = np.mean(power_ac, axis=1) + 1e-12
        flatness = float(np.median(geom_mean / arith_mean))
    else:
        flatness = 0.0

    return frame_rms, flatness


def assess_audio_quality(
    waveform: np.ndarray,
    *,
    sample_rate: int = TARGET_SAMPLE_RATE,
    aasist_window_samples: int = AASIST_TARGET_SAMPLES,
) -> AudioQualityReport:
    """Assess signal quality metrics on normalized mono audio before inference."""
    arr = np.asarray(waveform, dtype=np.float32).reshape(-1)
    n_samples = int(arr.size)
    duration_sec = round(n_samples / float(sample_rate), 4) if n_samples > 0 else 0.0

    if n_samples == 0:
        warning = QualityWarning(
            code="EMPTY_AUDIO",
            severity="critical",
            message="Audio waveform contains no samples.",
        )
        return AudioQualityReport(
            overall_quality="poor",
            reliability_impact="Critical — empty waveform cannot produce reliable predictions.",
            duration_sec=0.0,
            active_speech_sec=0.0,
            speech_activity_ratio=0.0,
            rms_energy=0.0,
            rms_dbfs=-160.0,
            peak_amplitude=0.0,
            clipping_ratio=0.0,
            clipped_samples=0,
            estimated_snr_db=None,
            noise_floor_rms=0.0,
            is_silent=True,
            has_insufficient_speech=True,
            has_low_energy=True,
            has_excessive_clipping=False,
            has_high_noise=False,
            is_short_duration=True,
            warnings=(warning,),
            quality_note=(
                "Audio quality assessment evaluates recording conditions only and never serves "
                "as proof of synthetic speech."
            ),
        )

    rms_energy = compute_rms_energy(arr)
    peak_amplitude = float(np.max(np.abs(arr)))
    rms_dbfs = round(20.0 * math.log10(max(rms_energy, 1e-8)), 2)

    clipped_samples = int(np.sum(np.abs(arr) >= CLIPPING_AMPLITUDE_THRESHOLD))
    clipping_ratio = clipped_samples / float(n_samples)

    frame_rms, quiet_flatness = _compute_frame_rms_and_flatness(arr, sample_rate=sample_rate)
    noise_floor_rms = float(np.percentile(frame_rms, 10))
    speech_peak_rms = float(np.percentile(frame_rms, 90))

    is_silent = (not math.isfinite(rms_energy)) or (rms_energy < SILENCE_RMS_THRESHOLD)

    # Detect steady continuous vocalization/tonal wave with zero silence pauses
    # (low quiet-frame spectral flatness + flat energy envelope) so we never
    # treat active continuous speech as high background noise or zero activity.
    continuous_clean_signal = (
        (not is_silent)
        and noise_floor_rms > 0.015
        and (speech_peak_rms / max(noise_floor_rms, 1e-8)) < 1.8
        and quiet_flatness < 0.22
    )

    if is_silent or speech_peak_rms < 0.003:
        active_mask = np.zeros_like(frame_rms, dtype=bool)
    elif continuous_clean_signal or noise_floor_rms <= 0.015:
        active_thresh = (
            max(0.004, noise_floor_rms * 2.0)
            if (not continuous_clean_signal and speech_peak_rms > noise_floor_rms * 2.5)
            else 0.004
        )
        active_mask = frame_rms >= active_thresh
    else:
        active_thresh = max(0.015, noise_floor_rms * 1.6)
        active_mask = frame_rms >= active_thresh

    speech_activity_ratio = float(np.mean(active_mask)) if frame_rms.size > 0 else 0.0
    active_speech_sec = round(duration_sec * speech_activity_ratio, 4)

    estimated_snr_db: float | None = None
    if (not is_silent) and (not continuous_clean_signal) and speech_peak_rms > 1e-6:
        if noise_floor_rms > 1e-6:
            snr_raw = 20.0 * math.log10(speech_peak_rms / noise_floor_rms)
            estimated_snr_db = round(max(-10.0, min(80.0, snr_raw)), 2)
        else:
            estimated_snr_db = 60.0

    has_low_energy = (not is_silent) and (rms_energy < LOW_ENERGY_RMS_THRESHOLD)
    is_short_duration = duration_sec < SHORT_CLIP_WARNING_SEC
    has_excessive_clipping = clipping_ratio >= CLIPPING_RATIO_WARNING_THRESHOLD

    # High-noise detection requires an elevated noise floor and low SNR with
    # either severe low SNR (<6 dB + broadband floor) or broadband quiet frames.
    has_high_noise = (
        not is_silent
        and not continuous_clean_signal
        and noise_floor_rms >= NOISE_FLOOR_WARNING_RMS
        and estimated_snr_db is not None
        and estimated_snr_db < LOW_SNR_WARNING_DB
        and (quiet_flatness >= 0.22 or estimated_snr_db < 6.0)
    )

    has_insufficient_speech = is_silent or (
        speech_activity_ratio < INSUFFICIENT_SPEECH_ACTIVITY_RATIO
        or (duration_sec >= 0.5 and active_speech_sec < min(INSUFFICIENT_ACTIVE_SPEECH_SEC, duration_sec * 0.6))
    )

    warnings: list[QualityWarning] = []
    if is_silent:
        warnings.append(
            QualityWarning(
                code="SILENCE",
                severity="critical",
                message=(
                    f"Recording appears nearly silent (RMS energy {rms_energy:.6f}); "
                    "no measurable speech signal is available for reliable inference."
                ),
            )
        )
    else:
        if has_insufficient_speech:
            warnings.append(
                QualityWarning(
                    code="INSUFFICIENT_SPEECH",
                    severity="warning",
                    message=(
                        f"Insufficient speech activity detected ({active_speech_sec:.2f}s active speech, "
                        f"{speech_activity_ratio * 100:.0f}% of recording). Long pauses or very quiet segments "
                        "may reduce model reliability."
                    ),
                )
            )
        if has_low_energy:
            warnings.append(
                QualityWarning(
                    code="LOW_ENERGY",
                    severity="warning",
                    message=(
                        f"Low overall audio energy ({rms_dbfs:.1f} dBFS, RMS {rms_energy:.4f}). "
                        "Speak closer to the microphone or use a clearer recording."
                    ),
                )
            )
        if has_excessive_clipping:
            warnings.append(
                QualityWarning(
                    code="EXCESSIVE_CLIPPING",
                    severity="warning",
                    message=(
                        f"Amplitude clipping detected on {clipping_ratio * 100:.2f}% of samples "
                        f"({clipped_samples} peak-saturated samples); distortion can degrade both spoof and speaker scores."
                    ),
                )
            )
        if has_high_noise:
            warnings.append(
                QualityWarning(
                    code="HIGH_BACKGROUND_NOISE",
                    severity="warning",
                    message=(
                        f"High background noise suspected (estimated SNR ~{estimated_snr_db:.1f} dB, "
                        f"noise floor RMS {noise_floor_rms:.4f}). Ambient noise increases false predictions."
                    ),
                )
            )
        if is_short_duration:
            warnings.append(
                QualityWarning(
                    code="SHORT_DURATION",
                    severity="warning",
                    message=(
                        f"Short recording ({duration_sec:.2f}s). Recommend at least 3-10 seconds of clear speech; "
                        "recordings under 4.04s are repeat-padded for AASIST and yield less stable ECAPA embeddings."
                    ),
                )
            )
        elif n_samples < aasist_window_samples:
            warnings.append(
                QualityWarning(
                    code="PADDED_AASIST_WINDOW",
                    severity="info",
                    message=(
                        f"Recording ({duration_sec:.2f}s) is shorter than AASIST's 4.04s (64,600-sample) window "
                        "and will be repeat-tiled during detection."
                    ),
                )
            )

    warning_count = sum(1 for w in warnings if w.severity in ("warning", "critical"))
    if is_silent or has_insufficient_speech or warning_count >= 2 or (has_high_noise and is_short_duration):
        overall_quality: QualityGrade = "poor"
        reliability_impact = (
            "Reduced reliability — audio quality issues may distort model predictions."
        )
    elif warning_count == 1:
        overall_quality = "fair"
        reliability_impact = (
            "Moderate signal caveat — review quality warning alongside model predictions."
        )
    else:
        overall_quality = "good"
        reliability_impact = "Clean signal conditions detected for CPU inference."

    return AudioQualityReport(
        overall_quality=overall_quality,
        reliability_impact=reliability_impact,
        duration_sec=duration_sec,
        active_speech_sec=active_speech_sec,
        speech_activity_ratio=round(speech_activity_ratio, 4),
        rms_energy=round(rms_energy, 6),
        rms_dbfs=rms_dbfs,
        peak_amplitude=round(peak_amplitude, 6),
        clipping_ratio=round(clipping_ratio, 6),
        clipped_samples=clipped_samples,
        estimated_snr_db=estimated_snr_db,
        noise_floor_rms=round(noise_floor_rms, 6),
        is_silent=is_silent,
        has_insufficient_speech=has_insufficient_speech,
        has_low_energy=has_low_energy,
        has_excessive_clipping=has_excessive_clipping,
        has_high_noise=has_high_noise,
        is_short_duration=is_short_duration,
        warnings=tuple(warnings),
        quality_note=(
            "Acoustic quality metrics assess recording health only and never constitute "
            "standalone proof of synthetic or spoofed speech."
        ),
    )
