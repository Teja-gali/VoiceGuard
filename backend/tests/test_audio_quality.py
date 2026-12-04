"""Unit tests for Phase 12 pre-inference audio quality assessment and multi-window segmentation."""

from __future__ import annotations

import math

import numpy as np

from app.utils.audio import (
    AASIST_TARGET_SAMPLES,
    TARGET_SAMPLE_RATE,
    compute_unique_window_coverage,
    segment_aasist_windows,
)
from app.utils.audio_quality import assess_audio_quality


def _speech_like_signal(duration_sec: float = 5.0, amp: float = 0.3) -> np.ndarray:
    n = int(round(duration_sec * TARGET_SAMPLE_RATE))
    t = np.arange(n, dtype=np.float64) / TARGET_SAMPLE_RATE
    # 3 Hz syllable envelope with voiced harmonics and short pauses
    env = np.maximum(0.0, np.sin(2.0 * math.pi * 1.5 * t))
    wave = amp * env * (
        0.55 * np.sin(2.0 * math.pi * 145.0 * t)
        + 0.30 * np.sin(2.0 * math.pi * 290.0 * t)
        + 0.15 * np.sin(2.0 * math.pi * 435.0 * t)
    )
    return wave.astype(np.float32)


def test_quality_good_speech_signal():
    wave = _speech_like_signal(duration_sec=5.0, amp=0.35)
    report = assess_audio_quality(wave)

    assert report.overall_quality == "good"
    assert report.is_silent is False
    assert report.has_insufficient_speech is False
    assert report.has_excessive_clipping is False
    assert report.has_high_noise is False
    assert report.is_short_duration is False
    assert report.speech_activity_ratio > 0.5
    assert "never" in report.quality_note.lower()


def test_quality_detects_silence():
    silence = np.zeros(TARGET_SAMPLE_RATE * 3, dtype=np.float32)
    report = assess_audio_quality(silence)

    assert report.overall_quality == "poor"
    assert report.is_silent is True
    assert report.has_insufficient_speech is True
    codes = {w.code for w in report.warnings}
    assert "SILENCE" in codes


def test_quality_detects_insufficient_speech_activity():
    # 5 seconds mostly near-silent with a tiny 0.25s speech burst
    wave = np.zeros(TARGET_SAMPLE_RATE * 5, dtype=np.float32)
    burst = _speech_like_signal(duration_sec=0.25, amp=0.35)
    wave[: burst.size] = burst
    report = assess_audio_quality(wave)

    assert report.overall_quality == "poor"
    assert report.is_silent is False
    assert report.has_insufficient_speech is True
    codes = {w.code for w in report.warnings}
    assert "INSUFFICIENT_SPEECH" in codes


def test_quality_detects_excessive_clipping():
    n = TARGET_SAMPLE_RATE * 4
    t = np.arange(n, dtype=np.float64) / TARGET_SAMPLE_RATE
    # Strong overdriven signal clipped to +-1.0
    wave = np.clip(2.5 * np.sin(2.0 * math.pi * 180.0 * t), -1.0, 1.0).astype(np.float32)
    report = assess_audio_quality(wave)

    assert report.has_excessive_clipping is True
    assert report.clipping_ratio > 0.01
    codes = {w.code for w in report.warnings}
    assert "EXCESSIVE_CLIPPING" in codes


def test_quality_detects_high_background_noise():
    rng = np.random.default_rng(7)
    speech = _speech_like_signal(duration_sec=5.0, amp=0.14)
    # Strong broadband background noise (~0.06 RMS everywhere -> low SNR)
    noise = rng.normal(0.0, 0.06, size=speech.shape[0]).astype(np.float32)
    noisy = np.clip(speech + noise, -1.0, 1.0)
    report = assess_audio_quality(noisy)

    assert report.has_high_noise is True
    assert report.estimated_snr_db is not None and report.estimated_snr_db < 12.0
    codes = {w.code for w in report.warnings}
    assert "HIGH_BACKGROUND_NOISE" in codes


def test_quality_warns_short_duration_and_low_energy():
    quiet_short = _speech_like_signal(duration_sec=1.2, amp=0.004)
    report = assess_audio_quality(quiet_short)

    assert report.is_short_duration is True
    assert report.has_low_energy is True
    assert report.overall_quality == "poor"
    codes = {w.code for w in report.warnings}
    assert "SHORT_DURATION" in codes
    assert "LOW_ENERGY" in codes


def test_aasist_window_segmentation_strategies_and_tails():
    # 10.0s recording = 160,000 samples (> 2 * 64,600)
    wave_10s = _speech_like_signal(duration_sec=10.0, amp=0.25)

    # 1. Baseline first_window
    w_first = segment_aasist_windows(wave_10s, strategy="first_window")
    assert len(w_first) == 1
    assert w_first[0].start_sample == 0
    assert w_first[0].end_sample == AASIST_TARGET_SAMPLES
    cov_first, ratio_first = compute_unique_window_coverage(w_first, len(wave_10s))
    assert cov_first == AASIST_TARGET_SAMPLES
    assert math.isclose(ratio_first, 64600 / 160000, rel_tol=1e-4)

    # 2. Non-overlapping with end-aligned tail -> 3 full windows, 100% unique coverage, 0 padding
    w_nonov = segment_aasist_windows(wave_10s, strategy="non_overlapping", tail_mode="end_aligned")
    assert len(w_nonov) == 3
    assert w_nonov[-1].is_tail_window is True
    assert w_nonov[-1].end_sample == len(wave_10s)
    assert all(w.waveform.shape == (AASIST_TARGET_SAMPLES,) for w in w_nonov)
    assert all(w.was_padded is False for w in w_nonov)
    cov_nonov, ratio_nonov = compute_unique_window_coverage(w_nonov, len(wave_10s))
    assert cov_nonov == len(wave_10s)
    assert math.isclose(ratio_nonov, 1.0, rel_tol=1e-6)

    # 3. Non-overlapping with repeat-padded partial tail -> tail retains partial valid fraction
    w_rep = segment_aasist_windows(wave_10s, strategy="non_overlapping", tail_mode="repeat_pad")
    assert len(w_rep) == 3
    assert w_rep[-1].is_tail_window is True
    assert w_rep[-1].was_padded is True
    assert w_rep[-1].valid_samples == 160000 - (2 * 64600)
    cov_rep, ratio_rep = compute_unique_window_coverage(w_rep, len(wave_10s))
    assert cov_rep == len(wave_10s)
    assert math.isclose(ratio_rep, 1.0, rel_tol=1e-6)

    # 4. 50% overlapping with end-aligned tail
    w_ov = segment_aasist_windows(
        wave_10s, strategy="overlapping", overlap_ratio=0.5, tail_mode="end_aligned"
    )
    assert len(w_ov) == 4
    cov_ov, ratio_ov = compute_unique_window_coverage(w_ov, len(wave_10s))
    assert cov_ov == len(wave_10s)
    assert math.isclose(ratio_ov, 1.0, rel_tol=1e-6)
