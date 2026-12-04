"""Unit tests for Phase 2 audio preprocessing utilities."""

from __future__ import annotations

import io
import math

import numpy as np
import pytest
import soundfile as sf

from app.utils.audio import (
    AASIST_TARGET_SAMPLES,
    TARGET_SAMPLE_RATE,
    AudioValidationError,
    align_pcm16_bytes,
    decode_pcm16_bytes,
    decode_wav_bytes,
    normalize_waveform,
    pad_or_trim_waveform,
    preprocess_audio,
    resample_audio,
    to_mono,
)


def _sine_wave(
    freq_hz: float,
    sample_rate: int,
    duration_sec: float,
    amplitude: float = 0.5,
) -> np.ndarray:
    """Generate a deterministic float32 sine wave."""
    num_samples = int(round(sample_rate * duration_sec))
    t = np.arange(num_samples, dtype=np.float64) / sample_rate
    return (amplitude * np.sin(2.0 * math.pi * freq_hz * t)).astype(np.float32)


def _make_wav_bytes(
    samples: np.ndarray,
    sample_rate: int = TARGET_SAMPLE_RATE,
    subtype: str = "PCM_16",
    fmt: str = "WAV",
) -> bytes:
    """Encode a NumPy array into in-memory WAV (or other SoundFile container) bytes."""
    buf = io.BytesIO()
    sf.write(buf, samples, sample_rate, subtype=subtype, format=fmt)
    return buf.getvalue()


def _make_pcm16_bytes(samples: np.ndarray) -> bytes:
    """Encode float32 [-1, 1] or int16 samples to raw little-endian 16-bit PCM bytes."""
    arr = np.asarray(samples)
    if arr.dtype != np.int16:
        scaled = np.clip(arr, -1.0, 1.0) * 32767.0
        arr = np.round(scaled).astype("<i2")
    else:
        arr = arr.astype("<i2", copy=False)
    return arr.tobytes()


# ---------------------------------------------------------------------------
# WAV decoding
# ---------------------------------------------------------------------------


def test_preprocess_wav_mono_16khz():
    tone = _sine_wave(440.0, TARGET_SAMPLE_RATE, 1.0, amplitude=0.6)
    wav_bytes = _make_wav_bytes(tone, TARGET_SAMPLE_RATE, subtype="PCM_16")

    result = preprocess_audio(wav_bytes, audio_format="auto")

    assert result.source_format == "wav"
    assert result.sample_rate == TARGET_SAMPLE_RATE
    assert result.original_sample_rate == TARGET_SAMPLE_RATE
    assert result.original_channels == 1
    assert result.original_samples == 16000
    assert result.waveform.dtype == np.float32
    assert result.waveform.ndim == 1
    assert np.all(result.waveform >= -1.0) and np.all(result.waveform <= 1.0)
    assert np.allclose(result.waveform, tone, atol=1e-4)
    assert result.aasist_input.shape == (AASIST_TARGET_SAMPLES,)
    assert result.was_padded is True
    assert result.was_trimmed is False


def test_decode_wav_rejects_non_wav_soundfile_container():
    tone = _sine_wave(440.0, TARGET_SAMPLE_RATE, 0.5)
    ogg_bytes = _make_wav_bytes(tone, TARGET_SAMPLE_RATE, subtype="VORBIS", fmt="OGG")

    with pytest.raises(AudioValidationError, match="WAV"):
        decode_wav_bytes(ogg_bytes)

    with pytest.raises(AudioValidationError, match="Unsupported audio format"):
        preprocess_audio(ogg_bytes, audio_format="auto")


# ---------------------------------------------------------------------------
# Raw Android PCM 16-bit decoding & odd-byte boundary handling
# ---------------------------------------------------------------------------


def test_preprocess_raw_android_pcm16():
    int16_samples = np.array([-32768, 0, 16384, 32767] * 800, dtype="<i2")
    pcm_bytes = int16_samples.tobytes()

    result = preprocess_audio(
        pcm_bytes,
        audio_format="pcm",
        sample_rate=16000,
        channels=1,
    )

    assert result.source_format == "pcm"
    assert result.sample_rate == 16000
    assert result.original_channels == 1
    assert result.original_samples == 3200
    assert result.dropped_trailing_bytes == 0
    assert result.waveform.dtype == np.float32
    assert math.isclose(float(result.waveform[0]), -1.0, rel_tol=1e-6)
    assert math.isclose(float(result.waveform[3]), 32767 / 32768.0, rel_tol=1e-5)
    assert result.waveform.min() >= -1.0
    assert result.waveform.max() <= 1.0


def test_odd_byte_pcm_boundary_handled_safely():
    tone = _sine_wave(300.0, 16000, 0.25)
    pcm_bytes = _make_pcm16_bytes(tone)
    odd_pcm = pcm_bytes + b"\x7f"  # 1 trailing incomplete byte

    result = preprocess_audio(odd_pcm, audio_format="pcm", sample_rate=16000, channels=1)

    assert result.dropped_trailing_bytes == 1
    assert result.original_samples == len(tone)
    assert result.waveform.dtype == np.float32

    with pytest.raises(AudioValidationError, match="Unaligned PCM"):
        decode_pcm16_bytes(odd_pcm, strict_alignment=True)


def test_align_pcm16_streaming_remainder_carryover():
    tone = _sine_wave(500.0, 16000, 0.2)
    full_pcm = _make_pcm16_bytes(tone)

    chunk1 = full_pcm[:1001]  # odd boundary
    chunk2 = full_pcm[1001:]

    aligned1, rem1 = align_pcm16_bytes(chunk1, channels=1)
    aligned2, rem2 = align_pcm16_bytes(chunk2, channels=1, remainder=rem1)

    assert len(rem1) == 1
    assert rem2 == b""
    assert aligned1 + aligned2 == full_pcm


# ---------------------------------------------------------------------------
# Invalid, corrupted, empty & insufficient inputs
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_input",
    [
        b"",
        bytearray(),
        None,
        "not-bytes",
    ],
)
def test_empty_and_wrong_type_rejected(bad_input):
    with pytest.raises(AudioValidationError):
        preprocess_audio(bad_input)  # type: ignore[arg-type]


def test_corrupted_wav_and_unsupported_containers_rejected():
    with pytest.raises(AudioValidationError, match="Invalid or corrupted WAV header"):
        preprocess_audio(b"not a wav file at all", audio_format="wav")

    # Valid RIFF/WAVE prefix followed by corrupted chunk metadata
    corrupted_riff = b"RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00CORRUPTED"
    with pytest.raises(AudioValidationError, match="Corrupted or unreadable WAV"):
        preprocess_audio(corrupted_riff, audio_format="auto")

    # Zero-frame valid WAV header
    empty_wav = _make_wav_bytes(np.zeros((0,), dtype=np.float32), 16000)
    with pytest.raises(AudioValidationError, match="zero samples"):
        preprocess_audio(empty_wav, audio_format="wav")

    # Known non-WAV container headers rejected in auto mode
    for magic in (b"fLaC\x00\x00\x00\x22", b"ID3\x03\x00\x00\x00", b"\x1a\x45\xdf\xa3test"):
        with pytest.raises(AudioValidationError, match="Unsupported audio format"):
            preprocess_audio(magic * 200, audio_format="auto")


def test_insufficient_audio_and_invalid_parameters():
    # Single byte cannot form one 16-bit PCM sample
    with pytest.raises(AudioValidationError, match="Insufficient PCM"):
        decode_pcm16_bytes(b"\x01", sample_rate=16000, channels=1)

    # Below minimum duration threshold (20 ms < 100 ms default)
    short_pcm = _make_pcm16_bytes(_sine_wave(440.0, 16000, 0.02))
    with pytest.raises(AudioValidationError, match="Insufficient audio duration"):
        preprocess_audio(short_pcm, audio_format="pcm", sample_rate=16000)

    # Invalid sample rate / channels / format name
    valid_pcm = _make_pcm16_bytes(_sine_wave(440.0, 16000, 0.2))
    with pytest.raises(AudioValidationError, match="sample_rate"):
        preprocess_audio(valid_pcm, audio_format="pcm", sample_rate=0)
    with pytest.raises(AudioValidationError, match="channels"):
        preprocess_audio(valid_pcm, audio_format="pcm", channels=0)
    with pytest.raises(AudioValidationError, match="Unsupported audio_format"):
        preprocess_audio(valid_pcm, audio_format="mp3")  # type: ignore[arg-type]


def test_nan_float_wav_rejected():
    bad_samples = np.array([0.1, np.nan, 0.2] * 1000, dtype=np.float32)
    float_wav = _make_wav_bytes(bad_samples, 16000, subtype="FLOAT")

    with pytest.raises(AudioValidationError, match="NaN or infinite"):
        preprocess_audio(float_wav, audio_format="wav")


# ---------------------------------------------------------------------------
# Mono conversion & sample-rate conversion
# ---------------------------------------------------------------------------


def test_stereo_wav_and_pcm_converted_to_mono():
    left = _sine_wave(440.0, 16000, 0.5, amplitude=0.8)
    right = np.zeros_like(left)
    stereo = np.column_stack([left, right])

    wav_bytes = _make_wav_bytes(stereo, 16000, subtype="PCM_16")
    wav_result = preprocess_audio(wav_bytes, audio_format="wav")

    assert wav_result.original_channels == 2
    assert wav_result.waveform.ndim == 1
    assert np.allclose(wav_result.waveform, left * 0.5, atol=1e-4)

    pcm_stereo_bytes = _make_pcm16_bytes(stereo)
    pcm_result = preprocess_audio(pcm_stereo_bytes, audio_format="pcm", sample_rate=16000, channels=2)
    assert pcm_result.original_channels == 2
    assert pcm_result.waveform.ndim == 1
    assert np.allclose(pcm_result.waveform, left * 0.5, atol=1e-4)


@pytest.mark.parametrize("orig_sr", [48000, 44100, 8000])
def test_resampling_to_16khz_preserves_frequency_and_bounds(orig_sr):
    tone = _sine_wave(440.0, orig_sr, 1.0, amplitude=0.9)
    wav_bytes = _make_wav_bytes(tone, orig_sr, subtype="PCM_16")

    result = preprocess_audio(wav_bytes, audio_format="wav")

    assert result.sample_rate == TARGET_SAMPLE_RATE
    assert result.original_sample_rate == orig_sr
    assert abs(result.original_samples - TARGET_SAMPLE_RATE) <= 2
    assert result.waveform.dtype == np.float32
    assert result.waveform.min() >= -1.0
    assert result.waveform.max() <= 1.0

    # Verify dominant frequency remains 440 Hz after resampling
    spectrum = np.abs(np.fft.rfft(result.waveform))
    freqs = np.fft.rfftfreq(len(result.waveform), d=1.0 / TARGET_SAMPLE_RATE)
    dominant_hz = freqs[int(np.argmax(spectrum))]
    assert abs(dominant_hz - 440.0) <= 5.0


def test_direct_helper_functions_contract():
    arr_16k = _sine_wave(250.0, 16000, 0.1)
    assert resample_audio(arr_16k, 16000, 16000) is not None
    assert len(resample_audio(arr_16k, 16000, 16000)) == len(arr_16k)

    clipped = normalize_waveform(np.array([-1.5, 0.25, 1.5], dtype=np.float32))
    assert clipped.dtype == np.float32
    assert np.allclose(clipped, [-1.0, 0.25, 1.0])

    stereo_2d = np.array([[0.4, -0.4], [0.8, 0.2]], dtype=np.float32)
    mono = to_mono(stereo_2d)
    assert mono.shape == (2,)
    assert np.allclose(mono, [0.0, 0.5])


# ---------------------------------------------------------------------------
# AASIST 64,600-sample padding / trimming while preserving original waveform
# ---------------------------------------------------------------------------


def test_padding_short_audio_preserves_original_and_pads_aasist_window():
    tone = _sine_wave(440.0, 16000, 1.0)  # 16,000 samples (< 64,600)
    wav_bytes = _make_wav_bytes(tone, 16000)

    result = preprocess_audio(wav_bytes, audio_format="wav", pad_mode="repeat")
    assert result.original_samples == 16000
    assert result.waveform.shape == (16000,)
    assert result.aasist_input.shape == (AASIST_TARGET_SAMPLES,)
    assert result.was_padded is True
    assert result.was_trimmed is False
    # Repeat-tiled check
    assert np.allclose(result.aasist_input[:16000], result.waveform)
    assert np.allclose(result.aasist_input[16000:32000], result.waveform)

    zero_padded, padded, trimmed = pad_or_trim_waveform(result.waveform, mode="zero")
    assert padded is True and trimmed is False
    assert zero_padded.shape == (AASIST_TARGET_SAMPLES,)
    assert np.all(zero_padded[16000:] == 0.0)


def test_trimming_long_audio_preserves_original_and_trims_aasist_window():
    tone = _sine_wave(440.0, 16000, 5.0)  # 80,000 samples (> 64,600)
    wav_bytes = _make_wav_bytes(tone, 16000)

    result = preprocess_audio(wav_bytes, audio_format="wav")

    assert result.original_samples == 80000
    assert result.waveform.shape == (80000,)
    assert result.aasist_input.shape == (AASIST_TARGET_SAMPLES,)
    assert result.was_padded is False
    assert result.was_trimmed is True
    assert np.allclose(result.aasist_input, result.waveform[:AASIST_TARGET_SAMPLES])


def test_exact_aasist_length_no_pad_or_trim():
    exact = np.linspace(-0.5, 0.5, AASIST_TARGET_SAMPLES, dtype=np.float32)
    out, padded, trimmed = pad_or_trim_waveform(exact)
    assert padded is False
    assert trimmed is False
    assert out.shape == (AASIST_TARGET_SAMPLES,)


def test_audio_module_has_no_fastapi_or_torch_dependency():
    import inspect
    import app.utils.audio as audio_mod

    source = inspect.getsource(audio_mod)
    assert "import fastapi" not in source
    assert "from fastapi" not in source
    assert "import torch" not in source
    assert "from torch" not in source
