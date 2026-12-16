"""AASIST-compatible 16 kHz mono preprocessing and acoustic/codec/mic augmentation.

Maintains exact sample-rate (16,000 Hz), mono conversion, polyphase resampling,
float32 [-1.0, 1.0] normalization, and 64,600-sample repeat-tiling parity with
`backend/app/utils/audio.py`, while adding training random-window crops and
noise/compression/microphone variation augmentations.
"""

from __future__ import annotations

import io
import math
from pathlib import Path
from typing import Any, Literal

import numpy as np
import soundfile as sf
from scipy import signal

TARGET_SAMPLE_RATE = 16000
AASIST_TARGET_SAMPLES = 64600  # ~4.0375s @ 16 kHz


def to_mono(samples: np.ndarray) -> np.ndarray:
    """Convert 1D or 2D audio array to 1D float32 mono."""
    arr = np.asarray(samples)
    if arr.ndim == 1:
        return arr.astype(np.float32, copy=False)
    if arr.ndim == 2:
        # Handle both (samples, channels) and (channels, samples) cleanly
        if arr.shape[0] <= 8 and arr.shape[1] > arr.shape[0]:
            arr = arr.T
        if arr.shape[1] == 1:
            return arr[:, 0].astype(np.float32, copy=False)
        return arr.mean(axis=1, dtype=np.float64).astype(np.float32)
    raise ValueError(f"Expected 1D or 2D audio array, got {arr.ndim}D")


def resample_polyphase(waveform: np.ndarray, orig_sr: int, target_sr: int = TARGET_SAMPLE_RATE) -> np.ndarray:
    """Resample 1D float32 audio using SciPy polyphase filtering matching backend/app/utils/audio.py."""
    arr = np.asarray(waveform, dtype=np.float32)
    if arr.size == 0:
        raise ValueError("Cannot resample empty audio array.")
    if orig_sr == target_sr:
        return arr
    divisor = math.gcd(target_sr, int(orig_sr))
    up = target_sr // divisor
    down = int(orig_sr) // divisor
    if max(up, down) <= 1000:
        out = signal.resample_poly(arr, up, down)
    else:
        n_out = max(1, int(round(arr.shape[0] * target_sr / float(orig_sr))))
        out = signal.resample(arr, n_out)
    return np.asarray(out, dtype=np.float32)


def normalize_float32(waveform: np.ndarray) -> np.ndarray:
    """Normalize integer or float waveforms to finite float32 within [-1.0, 1.0]."""
    arr = np.asarray(waveform)
    if np.issubdtype(arr.dtype, np.integer):
        info = np.iinfo(arr.dtype)
        scale = float(max(abs(info.min), abs(info.max))) or 32768.0
        arr = arr.astype(np.float32) / scale
    else:
        arr = arr.astype(np.float32, copy=False)
    if not np.all(np.isfinite(arr)):
        arr = np.nan_to_num(arr, nan=0.0, posinf=1.0, neginf=-1.0)
    peak = float(np.max(np.abs(arr))) if arr.size else 0.0
    if peak > 1.0:
        arr = arr / peak
    return np.clip(arr, -1.0, 1.0).astype(np.float32, copy=False)


def standardize_to_16k_mono(samples: np.ndarray, orig_sr: int) -> np.ndarray:
    """Convert raw audio samples from any rate/channels to 16 kHz mono float32 in [-1.0, 1.0]."""
    mono = normalize_float32(to_mono(samples))
    resampled = resample_polyphase(mono, orig_sr, TARGET_SAMPLE_RATE)
    return np.clip(resampled, -1.0, 1.0).astype(np.float32, copy=False)


def decode_audio_bytes_to_16k_mono(audio_bytes: bytes, *, filename: str | None = None) -> tuple[np.ndarray, int]:
    """Decode WAV/FLAC/OGG or compressed WebM/MP3/M4A bytes into 16 kHz mono float32."""
    # Try fast libsndfile path first
    try:
        with sf.SoundFile(io.BytesIO(audio_bytes)) as fh:
            data = fh.read(dtype="float32", always_2d=True)
            return standardize_to_16k_mono(data, int(fh.samplerate)), int(fh.samplerate)
    except Exception:
        pass

    # Fallback to PyAV for MP3/WebM/Opus/M4A
    import av

    chunks: list[np.ndarray] = []
    orig_sr = TARGET_SAMPLE_RATE
    with av.open(io.BytesIO(audio_bytes), mode="r") as container:
        audio_stream = next((s for s in container.streams if s.type == "audio"), None)
        if audio_stream is None:
            raise ValueError(f"No audio stream found in {filename or 'buffer'}")
        orig_sr = int(audio_stream.rate or TARGET_SAMPLE_RATE)
        resampler = av.AudioResampler(format="flt", layout="mono", rate=TARGET_SAMPLE_RATE)
        for frame in container.decode(audio_stream):
            for rf in resampler.resample(frame):
                arr = rf.to_ndarray().reshape(-1)
                if arr.size:
                    chunks.append(arr.astype(np.float32))
        for rf in resampler.resample(None):
            arr = rf.to_ndarray().reshape(-1)
            if arr.size:
                chunks.append(arr.astype(np.float32))
    if not chunks:
        raise ValueError(f"Decoded zero audio frames from {filename or 'buffer'}")
    waveform = normalize_float32(np.concatenate(chunks, axis=0))
    return waveform, orig_sr


def decode_hf_audio_field(audio_field: Any) -> tuple[np.ndarray, int]:
    """Decode HuggingFace row `audio` dict or datasets-server asset dict/bytes."""
    if isinstance(audio_field, dict):
        if "array" in audio_field and audio_field["array"] is not None:
            sr = int(audio_field.get("sampling_rate") or TARGET_SAMPLE_RATE)
            return standardize_to_16k_mono(np.asarray(audio_field["array"]), sr), sr
        if audio_field.get("bytes"):
            return decode_audio_bytes_to_16k_mono(audio_field["bytes"], filename=audio_field.get("path"))
        if audio_field.get("path") and Path(audio_field["path"]).is_file():
            return decode_audio_bytes_to_16k_mono(
                Path(audio_field["path"]).read_bytes(), filename=audio_field["path"]
            )
    raise ValueError(f"Unsupported audio payload type: {type(audio_field).__name__}")


def pad_or_crop_window(
    waveform: np.ndarray,
    *,
    target_samples: int = AASIST_TARGET_SAMPLES,
    crop_mode: Literal["first", "random", "center"] = "first",
    rng: np.random.Generator | None = None,
) -> np.ndarray:
    """Frame 1D 16 kHz mono waveform to exact `target_samples` via crop or repeat-tiling."""
    arr = np.asarray(waveform, dtype=np.float32).reshape(-1)
    n = int(arr.shape[0])
    if n == 0:
        raise ValueError("Empty waveform cannot be framed.")
    if n == target_samples:
        return arr.copy()
    if n > target_samples:
        if crop_mode == "random":
            gen = rng or np.random.default_rng()
            start = int(gen.integers(0, n - target_samples + 1))
        elif crop_mode == "center":
            start = (n - target_samples) // 2
        else:
            start = 0
        return np.ascontiguousarray(arr[start : start + target_samples], dtype=np.float32)

    repeats = (target_samples // n) + 1
    return np.ascontiguousarray(np.tile(arr, repeats)[:target_samples], dtype=np.float32)


def segment_nonoverlap_end_aligned(
    waveform: np.ndarray,
    *,
    window_samples: int = AASIST_TARGET_SAMPLES,
    max_windows: int = 32,
) -> list[tuple[np.ndarray, float]]:
    """Mirror backend/app/utils/audio.py non_overlapping + end_aligned windowing.

    Returns list of `(window_waveform, valid_fraction)` tuples for weighted logit aggregation.
    """
    arr = np.asarray(waveform, dtype=np.float32).reshape(-1)
    total = int(arr.shape[0])
    if total <= window_samples:
        valid_frac = min(1.0, total / float(window_samples))
        return [(pad_or_crop_window(arr, target_samples=window_samples, crop_mode="first"), max(valid_frac, 1e-3))]

    windows: list[tuple[np.ndarray, float]] = []
    start = 0
    max_end = 0
    while start + window_samples <= total and len(windows) < max_windows:
        end = start + window_samples
        windows.append((np.ascontiguousarray(arr[start:end], dtype=np.float32), 1.0))
        max_end = end
        start += window_samples

    if max_end < total and len(windows) < max_windows:
        tail_start = max(0, total - window_samples)
        chunk = np.ascontiguousarray(arr[tail_start:total], dtype=np.float32)
        if chunk.shape[0] < window_samples:
            chunk = pad_or_crop_window(chunk, target_samples=window_samples, crop_mode="first")
        windows.append((chunk, 1.0))
    return windows


# ---------------------------------------------------------------------------
# Phase 15 Task 13: Noise, Codec Compression & Microphone Augmentations
# ---------------------------------------------------------------------------


def apply_snr_noise(
    waveform: np.ndarray,
    snr_db: float,
    rng: np.random.Generator,
    *,
    pink_blend: float = 0.5,
) -> np.ndarray:
    """Add realistic colored/ambient noise at target SNR dB without changing class label."""
    arr = np.asarray(waveform, dtype=np.float32)
    sig_power = float(np.mean(np.square(arr.astype(np.float64))))
    if sig_power < 1e-10:
        return arr

    white = rng.normal(0.0, 1.0, size=arr.shape[0]).astype(np.float64)
    # 1-pole lowpass approximation of room/microphone pink-brown ambient hum
    pink = signal.lfilter([0.12], [1.0, -0.88], white)
    pink = pink / (np.std(pink) + 1e-9)
    noise = (1.0 - pink_blend) * white + pink_blend * pink
    noise = noise / (np.std(noise) + 1e-9)

    noise_power = sig_power / (10.0 ** (snr_db / 10.0))
    scaled = noise * math.sqrt(noise_power)
    return np.clip(arr.astype(np.float64) + scaled, -1.0, 1.0).astype(np.float32)


def apply_mic_channel_variation(
    waveform: np.ndarray,
    rng: np.random.Generator,
    sample_rate: int = TARGET_SAMPLE_RATE,
) -> np.ndarray:
    """Simulate laptop/phone microphone frequency rolloff and gain differences."""
    arr = np.asarray(waveform, dtype=np.float64)
    hp_cutoff = float(rng.uniform(80.0, 260.0))
    lp_cutoff = float(rng.uniform(3400.0, 7400.0))

    b_hp, a_hp = signal.butter(2, hp_cutoff / (sample_rate * 0.5), btype="highpass")
    b_lp, a_lp = signal.butter(2, lp_cutoff / (sample_rate * 0.5), btype="lowpass")
    filtered = signal.lfilter(b_hp, a_hp, arr)
    filtered = signal.lfilter(b_lp, a_lp, filtered)

    peak = float(np.max(np.abs(filtered))) if filtered.size else 1.0
    if peak > 1e-6:
        target_peak = float(rng.uniform(0.35, 0.92))
        filtered = filtered * (target_peak / peak)
    return np.clip(filtered, -1.0, 1.0).astype(np.float32)


def apply_telephony_narrowband(
    waveform: np.ndarray,
    sample_rate: int = TARGET_SAMPLE_RATE,
) -> np.ndarray:
    """Simulate 8 kHz narrowband telephony + mu-law quantization & upsampling back to 16 kHz."""
    arr = np.asarray(waveform, dtype=np.float32)
    down = resample_polyphase(arr, sample_rate, 8000)
    mu = 255.0
    companded = np.sign(down) * np.log1p(mu * np.abs(down)) / math.log1p(mu)
    quantized = np.round(companded * 127.0) / 127.0
    expanded = np.sign(quantized) * (1.0 / mu) * ((1.0 + mu) ** np.abs(quantized) - 1.0)
    return resample_polyphase(expanded.astype(np.float32), 8000, sample_rate)


def apply_codec_compression(
    waveform: np.ndarray,
    codec: Literal["mp3", "opus"] = "opus",
    bitrate: int = 24000,
) -> np.ndarray:
    """Round-trip encode/decode via PyAV to inject real MP3/WebM-Opus compression artifacts."""
    import av

    fmt = "mp3" if codec == "mp3" else "webm"
    av_codec = "libmp3lame" if codec == "mp3" else "libopus"
    encode_sr = 48000 if codec == "opus" else TARGET_SAMPLE_RATE
    arr = resample_polyphase(waveform, TARGET_SAMPLE_RATE, encode_sr) if encode_sr != TARGET_SAMPLE_RATE else waveform

    buf = io.BytesIO()
    with av.open(buf, mode="w", format=fmt) as container:
        stream = container.add_stream(av_codec, rate=encode_sr)
        stream.bit_rate = int(bitrate)
        frame = av.AudioFrame.from_ndarray(np.ascontiguousarray(arr[None, :], dtype=np.float32), format="fltp", layout="mono")
        frame.sample_rate = encode_sr
        for pkt in stream.encode(frame):
            container.mux(pkt)
        for pkt in stream.encode(None):
            container.mux(pkt)

    decoded, _ = decode_audio_bytes_to_16k_mono(buf.getvalue())
    # Align length closely to original
    if decoded.shape[0] > waveform.shape[0]:
        return np.ascontiguousarray(decoded[: waveform.shape[0]], dtype=np.float32)
    return decoded


def augment_waveform(
    waveform: np.ndarray,
    *,
    rng: np.random.Generator,
    noise_prob: float = 0.45,
    codec_prob: float = 0.35,
    mic_prob: float = 0.40,
    allow_av_codec: bool = True,
) -> tuple[np.ndarray, dict[str, Any]]:
    """Apply stochastic training augmentations mimicking real microphones, background noise, and codecs."""
    out = np.asarray(waveform, dtype=np.float32)
    applied: list[str] = []

    if rng.random() < mic_prob:
        out = apply_mic_channel_variation(out, rng)
        applied.append("mic_eq")

    if rng.random() < codec_prob:
        roll = rng.random()
        if roll < 0.34 or not allow_av_codec:
            out = apply_telephony_narrowband(out)
            applied.append("telephony_8k_mulaw")
        elif roll < 0.67:
            br = int(rng.choice([16000, 24000, 48000]))
            out = apply_codec_compression(out, codec="opus", bitrate=br)
            applied.append(f"opus_{br//1000}k")
        else:
            br = int(rng.choice([32000, 64000, 96000]))
            out = apply_codec_compression(out, codec="mp3", bitrate=br)
            applied.append(f"mp3_{br//1000}k")

    if rng.random() < noise_prob:
        snr = float(rng.uniform(8.0, 24.0))
        out = apply_snr_noise(out, snr, rng)
        applied.append(f"noise_{snr:.1f}dB")

    return np.clip(out, -1.0, 1.0).astype(np.float32, copy=False), {"augmentations": applied}
