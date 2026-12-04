"""Audio preprocessing utilities for VoiceGuard.

Framework-independent module handling:
- WAV decoding via SoundFile (no FFmpeg/PyAV required)
- Raw Android 16-bit little-endian PCM decoding via NumPy (no FFmpeg/PyAV required)
- Browser/compressed container decoding (WebM/Opus, MP3, OGG, M4A/AAC, FLAC) via PyAV
- Mono downmixing, 16 kHz polyphase resampling, float32 normalization in [-1.0, 1.0]
- Deterministic 64,600-sample window framing matching clovaai/aasist data_utils.pad()
"""

from __future__ import annotations

import io
import math
from dataclasses import dataclass
from typing import Literal

import numpy as np
import soundfile as sf
from scipy import signal

TARGET_SAMPLE_RATE = 16000
AASIST_TARGET_SAMPLES = 64600
PCM_SAMPLE_WIDTH_BYTES = 2
DEFAULT_MIN_DURATION_SEC = 0.1
DEFAULT_MAX_DURATION_SEC = 120.0
MAX_SAMPLE_RATE = 384000
MAX_CHANNELS = 16

AudioFormat = Literal["auto", "wav", "pcm"]
UploadAudioFormat = Literal["auto", "wav", "webm", "mp3", "ogg", "m4a", "flac", "pcm"]
PadMode = Literal["repeat", "zero"]

_UNSUPPORTED_SIGNATURES: tuple[tuple[bytes, str], ...] = (
    (b"OggS", "OGG"),
    (b"fLaC", "FLAC"),
    (b"ID3", "MP3 (ID3)"),
    (b"\x1a\x45\xdf\xa3", "WebM/Matroska"),
)

_CONTAINER_SIGNATURES: tuple[tuple[bytes, str], ...] = (
    (b"\x1a\x45\xdf\xa3", "webm"),
    (b"OggS", "ogg"),
    (b"fLaC", "flac"),
    (b"ID3", "mp3"),
)

_PYAV_EXPECTED_FORMATS: dict[str, tuple[str, ...]] = {
    "webm": ("matroska", "webm"),
    "ogg": ("ogg",),
    "flac": ("flac",),
    "mp3": ("mp3",),
    "m4a": ("mov", "mp4", "m4a", "3gp", "3g2", "mj2"),
}


class AudioValidationError(ValueError):
    """Raised when audio bytes or audio parameters fail validation."""


@dataclass(frozen=True)
class PreprocessedAudio:
    """Result of audio preprocessing with optional AASIST-window array."""

    waveform: np.ndarray
    aasist_input: np.ndarray | None
    sample_rate: int
    original_sample_rate: int
    original_channels: int
    original_samples: int
    duration_sec: float
    source_format: str
    was_padded: bool
    was_trimmed: bool
    dropped_trailing_bytes: int = 0


def compute_rms_energy(waveform: np.ndarray) -> float:
    """Compute root-mean-square signal energy of a normalized waveform."""
    arr = np.asarray(waveform, dtype=np.float64)
    if arr.size == 0:
        return 0.0
    return float(np.sqrt(np.mean(np.square(arr))))


def _ensure_bytes(audio_bytes: bytes | bytearray | memoryview) -> bytes:
    """Validate raw byte-like input and reject empty buffers."""
    if not isinstance(audio_bytes, (bytes, bytearray, memoryview)):
        raise AudioValidationError(
            f"Expected bytes-like audio input, got {type(audio_bytes).__name__}."
        )
    data = bytes(audio_bytes)
    if not data:
        raise AudioValidationError("Audio input is empty.")
    return data


def _validate_positive_int(value: int, name: str, max_value: int) -> int:
    """Validate an integer parameter within [1, max_value]."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise AudioValidationError(f"{name} must be an integer, got {type(value).__name__}.")
    if value < 1 or value > max_value:
        raise AudioValidationError(
            f"{name} must be between 1 and {max_value}, got {value}."
        )
    return value


def _is_wav_header(data: bytes) -> bool:
    """Return True if bytes start with a standard RIFF/RF64/RIFX WAVE header."""
    return (
        len(data) >= 12
        and data[:4] in (b"RIFF", b"RIFX", b"RF64")
        and data[8:12] == b"WAVE"
    )


def _detect_compressed_container(data: bytes) -> str | None:
    """Detect compressed audio container format from header magic bytes."""
    for magic, fmt in _CONTAINER_SIGNATURES:
        if data.startswith(magic):
            return fmt
    if len(data) >= 12 and data[4:8] == b"ftyp":
        return "m4a"
    if len(data) >= 2 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0:
        # Distinguish MP3 sync (layer != 00) from AAC ADTS (layer == 00)
        layer = (data[1] >> 1) & 0x03
        return "m4a" if layer == 0 else "mp3"
    return None


def _detect_unsupported_container(data: bytes) -> str | None:
    """Detect non-WAV containers to prevent misinterpreting them as raw PCM."""
    for magic, label in _UNSUPPORTED_SIGNATURES:
        if data.startswith(magic):
            return label
    if len(data) >= 12 and data[4:8] == b"ftyp":
        return "MP4/M4A"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] != b"WAVE":
        return "Non-WAVE RIFF"
    if len(data) >= 2 and data[0] == 0xFF and (data[1] & 0xE0) == 0xE0:
        return "MP3/ADTS stream"
    return None


def align_pcm16_bytes(
    audio_bytes: bytes | bytearray | memoryview,
    channels: int = 1,
    remainder: bytes = b"",
) -> tuple[bytes, bytes]:
    """Align raw PCM 16-bit audio bytes to complete multi-channel sample frames.

    Any trailing incomplete bytes (such as odd-byte chunks on a WebSocket
    boundary) are returned separately in ``remainder`` so callers can either
    drop them safely or prepend them to the next incoming chunk.
    """
    _validate_positive_int(channels, "channels", MAX_CHANNELS)
    if not isinstance(remainder, (bytes, bytearray, memoryview)):
        raise AudioValidationError(
            f"Expected bytes-like remainder, got {type(remainder).__name__}."
        )
    if not isinstance(audio_bytes, (bytes, bytearray, memoryview)):
        raise AudioValidationError(
            f"Expected bytes-like audio input, got {type(audio_bytes).__name__}."
        )

    combined = bytes(remainder) + bytes(audio_bytes)
    frame_bytes = PCM_SAMPLE_WIDTH_BYTES * channels
    usable_len = len(combined) - (len(combined) % frame_bytes)
    return combined[:usable_len], combined[usable_len:]


def decode_wav_bytes(audio_bytes: bytes | bytearray | memoryview) -> tuple[np.ndarray, int, int]:
    """Decode WAV bytes without FFmpeg using SoundFile.

    Returns:
        Tuple of ``(samples_2d_float32, sample_rate, channels)``.
    """
    data = _ensure_bytes(audio_bytes)
    if not _is_wav_header(data):
        raise AudioValidationError("Invalid or corrupted WAV header (expected RIFF/WAVE).")

    try:
        with sf.SoundFile(io.BytesIO(data)) as wav_file:
            if wav_file.format not in ("WAV", "WAVEX", "RF64"):
                raise AudioValidationError(
                    f"Unsupported container format '{wav_file.format}'; expected WAV."
                )
            sample_rate = _validate_positive_int(
                int(wav_file.samplerate), "WAV sample_rate", MAX_SAMPLE_RATE
            )
            channels = _validate_positive_int(
                int(wav_file.channels), "WAV channels", MAX_CHANNELS
            )
            samples = wav_file.read(dtype="float32", always_2d=True)
    except AudioValidationError:
        raise
    except (sf.LibsndfileError, RuntimeError, ValueError) as exc:
        raise AudioValidationError(f"Corrupted or unreadable WAV audio: {exc}") from exc

    if samples.size == 0 or samples.shape[0] == 0:
        raise AudioValidationError("WAV audio contains zero samples.")
    if not np.all(np.isfinite(samples)):
        raise AudioValidationError("WAV audio contains NaN or infinite sample values.")

    return samples, sample_rate, channels


def decode_pcm16_bytes(
    audio_bytes: bytes | bytearray | memoryview,
    sample_rate: int = TARGET_SAMPLE_RATE,
    channels: int = 1,
    *,
    strict_alignment: bool = False,
) -> tuple[np.ndarray, int, int, int]:
    """Decode raw 16-bit little-endian signed PCM bytes (Android AudioRecord).

    Handles odd-byte or incomplete multi-channel frame boundaries safely by
    dropping trailing incomplete bytes unless ``strict_alignment=True``.

    Returns:
        Tuple of ``(samples_2d_float32, sample_rate, channels, dropped_trailing_bytes)``.
    """
    _validate_positive_int(sample_rate, "sample_rate", MAX_SAMPLE_RATE)
    _validate_positive_int(channels, "channels", MAX_CHANNELS)
    data = _ensure_bytes(audio_bytes)

    aligned, trailing = align_pcm16_bytes(data, channels=channels)
    if strict_alignment and trailing:
        raise AudioValidationError(
            f"Unaligned PCM 16-bit input: {len(trailing)} trailing byte(s) do not form a complete frame."
        )
    if not aligned:
        frame_bytes = PCM_SAMPLE_WIDTH_BYTES * channels
        raise AudioValidationError(
            f"Insufficient PCM audio data: {len(data)} byte(s) received, "
            f"at least {frame_bytes} bytes required for 1 frame."
        )

    int16_samples = np.frombuffer(aligned, dtype="<i2")
    float_samples = (int16_samples.astype(np.float32) / 32768.0).reshape(-1, channels)
    return float_samples, sample_rate, channels, len(trailing)


def decode_container_bytes(
    audio_bytes: bytes | bytearray | memoryview,
    *,
    expected_format: str | None = None,
    max_duration_sec: float = DEFAULT_MAX_DURATION_SEC,
) -> tuple[np.ndarray, int, int, str]:
    """Decode compressed browser/upload containers (WebM/Opus, MP3, OGG, M4A, FLAC) via PyAV.

    Returns:
        Tuple of ``(samples_2d_float32, sample_rate, channels, detected_format)``.
    """
    import av

    data = _ensure_bytes(audio_bytes)
    detected = _detect_compressed_container(data)
    if expected_format is not None and detected is not None and detected != expected_format:
        raise AudioValidationError(
            f"Audio container mismatch: expected '{expected_format}', detected '{detected}'."
        )

    if max_duration_sec <= 0:
        raise AudioValidationError("max_duration_sec must be positive.")

    format_hint = expected_format or detected
    open_kwargs = {"format": format_hint} if format_hint in ("mp3", "ogg", "flac", "webm") else {}

    try:
        with av.open(io.BytesIO(data), mode="r", **open_kwargs) as container:
            container_names = tuple(
                part.strip().lower() for part in (container.format.name or "").split(",") if part.strip()
            )
            if expected_format is not None and expected_format in _PYAV_EXPECTED_FORMATS:
                allowed = _PYAV_EXPECTED_FORMATS[expected_format]
                if not any(name in allowed for name in container_names):
                    raise AudioValidationError(
                        f"Audio container mismatch: expected '{expected_format}', got '{container.format.name}'."
                    )

            audio_stream = next((s for s in container.streams if s.type == "audio"), None)
            if audio_stream is None:
                raise AudioValidationError("Uploaded container does not contain an audio stream.")

            orig_sr = int(audio_stream.rate or 0)
            orig_ch = int(audio_stream.channels or 0)
            resampler: av.AudioResampler | None = None
            chunks: list[np.ndarray] = []
            total_samples = 0
            max_samples: int | None = None

            for frame in container.decode(audio_stream):
                if orig_sr <= 0:
                    orig_sr = int(frame.sample_rate or 0)
                if orig_ch <= 0:
                    orig_ch = int(frame.layout.nb_channels or 0)
                if orig_sr <= 0 or orig_ch <= 0:
                    raise AudioValidationError("Decoded audio frame has invalid sample rate or channels.")

                if resampler is None:
                    _validate_positive_int(orig_sr, "audio sample_rate", MAX_SAMPLE_RATE)
                    _validate_positive_int(orig_ch, "audio channels", MAX_CHANNELS)
                    layout_name = frame.layout.name or audio_stream.layout.name
                    resampler = av.AudioResampler(format="fltp", layout=layout_name, rate=orig_sr)
                    max_samples = int(math.ceil(max_duration_sec * orig_sr))

                for resampled in resampler.resample(frame):
                    arr = resampled.to_ndarray()
                    total_samples += arr.shape[1]
                    if max_samples is not None and total_samples > max_samples:
                        raise AudioValidationError(
                            f"Audio duration exceeds maximum allowed {max_duration_sec:.1f}s."
                        )
                    chunks.append(arr)

            if resampler is not None:
                for resampled in resampler.resample(None):
                    arr = resampled.to_ndarray()
                    total_samples += arr.shape[1]
                    if max_samples is not None and total_samples > max_samples:
                        raise AudioValidationError(
                            f"Audio duration exceeds maximum allowed {max_duration_sec:.1f}s."
                        )
                    chunks.append(arr)
    except AudioValidationError:
        raise
    except (av.FFmpegError, ValueError, RuntimeError) as exc:
        raise AudioValidationError(f"Corrupted or unreadable compressed audio: {exc}") from exc

    if not chunks or orig_sr <= 0 or orig_ch <= 0:
        raise AudioValidationError("Compressed audio contains zero decodable samples.")

    # Concatenate planar chunks (channels, samples) -> (samples, channels)
    samples_2d = np.concatenate(chunks, axis=1).T.astype(np.float32, copy=False)
    if samples_2d.shape[0] == 0:
        raise AudioValidationError("Compressed audio contains zero samples.")
    if not np.all(np.isfinite(samples_2d)):
        raise AudioValidationError("Compressed audio contains NaN or infinite sample values.")

    resolved_label = detected or expected_format or (container_names[0] if container_names else "compressed")
    return samples_2d, orig_sr, orig_ch, resolved_label


def to_mono(waveform: np.ndarray) -> np.ndarray:
    """Convert 1D or 2D (samples, channels) waveform to a 1D mono float32 array."""
    arr = np.asarray(waveform)
    if arr.size == 0:
        raise AudioValidationError("Cannot convert empty audio to mono.")
    if arr.ndim == 1:
        return arr.astype(np.float32, copy=False)
    if arr.ndim == 2:
        if arr.shape[1] == 0:
            raise AudioValidationError("Audio array has zero channels.")
        if arr.shape[1] == 1:
            return arr[:, 0].astype(np.float32, copy=False)
        return arr.mean(axis=1, dtype=np.float64).astype(np.float32)
    raise AudioValidationError(f"Expected 1D or 2D audio array, got {arr.ndim}D.")


def resample_audio(
    waveform: np.ndarray,
    orig_sample_rate: int,
    target_sample_rate: int = TARGET_SAMPLE_RATE,
) -> np.ndarray:
    """Resample a 1D waveform to ``target_sample_rate`` using SciPy polyphase filtering."""
    _validate_positive_int(orig_sample_rate, "orig_sample_rate", MAX_SAMPLE_RATE)
    _validate_positive_int(target_sample_rate, "target_sample_rate", MAX_SAMPLE_RATE)

    arr = np.asarray(waveform, dtype=np.float32)
    if arr.ndim != 1 or arr.size == 0:
        raise AudioValidationError("Resampling requires a non-empty 1D waveform.")

    if orig_sample_rate == target_sample_rate:
        return arr

    divisor = math.gcd(target_sample_rate, orig_sample_rate)
    up = target_sample_rate // divisor
    down = orig_sample_rate // divisor

    if max(up, down) <= 1000:
        resampled = signal.resample_poly(arr, up, down)
    else:
        target_len = max(1, int(round(arr.shape[0] * target_sample_rate / orig_sample_rate)))
        resampled = signal.resample(arr, target_len)

    return np.asarray(resampled, dtype=np.float32)


def normalize_waveform(waveform: np.ndarray) -> np.ndarray:
    """Validate finiteness and bound a waveform to float32 in [-1.0, 1.0]."""
    arr = np.asarray(waveform, dtype=np.float32)
    if arr.size == 0:
        raise AudioValidationError("Cannot normalize an empty waveform.")
    if not np.all(np.isfinite(arr)):
        raise AudioValidationError("Audio waveform contains NaN or infinite values.")
    return np.clip(arr, -1.0, 1.0).astype(np.float32, copy=False)


def pad_or_trim_waveform(
    waveform: np.ndarray,
    target_samples: int = AASIST_TARGET_SAMPLES,
    mode: PadMode = "repeat",
) -> tuple[np.ndarray, bool, bool]:
    """Pad or trim a 1D waveform to ``target_samples`` for AASIST input.

    Uses repeat-tiling by default (matching clovaai/aasist data_utils.pad()) or zero-padding.

    Returns:
        Tuple of ``(fixed_waveform, was_padded, was_trimmed)``.
    """
    _validate_positive_int(target_samples, "target_samples", MAX_SAMPLE_RATE * 600)
    if mode not in ("repeat", "zero"):
        raise AudioValidationError(f"Unsupported pad mode '{mode}'; expected 'repeat' or 'zero'.")

    arr = np.asarray(waveform, dtype=np.float32)
    if arr.ndim != 1 or arr.size == 0:
        raise AudioValidationError("Padding/trimming requires a non-empty 1D waveform.")

    num_samples = arr.shape[0]
    if num_samples == target_samples:
        return arr, False, False
    if num_samples > target_samples:
        return arr[:target_samples].copy(), False, True

    if mode == "repeat":
        repeats = (target_samples // num_samples) + 1
        padded = np.tile(arr, repeats)[:target_samples]
    else:
        padded = np.pad(arr, (0, target_samples - num_samples), mode="constant")

    return padded.astype(np.float32, copy=False), True, False


@dataclass(frozen=True)
class AasistWindow:
    """One fixed-size (64,600-sample) window prepared for AASIST CPU inference."""

    window_index: int
    start_sample: int
    end_sample: int
    start_sec: float
    end_sec: float
    valid_samples: int
    valid_fraction: float
    was_padded: bool
    is_tail_window: bool
    waveform: np.ndarray


def compute_unique_window_coverage(
    windows: list[AasistWindow] | tuple[AasistWindow, ...],
    total_samples: int,
) -> tuple[int, float]:
    """Compute unique original samples covered by AASIST windows and ratio in [0, 1]."""
    if total_samples <= 0 or not windows:
        return 0, 0.0
    intervals = sorted((max(0, w.start_sample), min(total_samples, w.end_sample)) for w in windows)
    covered = 0
    cur_start, cur_end = intervals[0]
    for st, en in intervals[1:]:
        if st <= cur_end:
            cur_end = max(cur_end, en)
        else:
            covered += max(0, cur_end - cur_start)
            cur_start, cur_end = st, en
    covered += max(0, cur_end - cur_start)
    return covered, min(1.0, covered / float(total_samples))


def segment_aasist_windows(
    waveform: np.ndarray,
    *,
    sample_rate: int = TARGET_SAMPLE_RATE,
    window_samples: int = AASIST_TARGET_SAMPLES,
    strategy: Literal["first_window", "non_overlapping", "overlapping"] = "non_overlapping",
    overlap_ratio: float = 0.5,
    tail_mode: Literal["end_aligned", "repeat_pad", "skip"] = "end_aligned",
    pad_mode: PadMode = "repeat",
    max_windows: int = 128,
) -> list[AasistWindow]:
    """Segment a 16 kHz mono waveform into official 64,600-sample AASIST windows.

    Preserves the Phase 4-11 baseline when ``strategy='first_window'`` and supports
    non-overlapping or overlapping sequential full-recording evaluation.
    """
    arr = np.asarray(waveform, dtype=np.float32).reshape(-1)
    if arr.size == 0:
        raise AudioValidationError("Cannot segment an empty waveform for AASIST.")
    total = int(arr.shape[0])

    if strategy not in ("first_window", "non_overlapping", "overlapping"):
        raise AudioValidationError(f"Unsupported AASIST window strategy '{strategy}'.")
    if tail_mode not in ("end_aligned", "repeat_pad", "skip"):
        raise AudioValidationError(f"Unsupported AASIST tail_mode '{tail_mode}'.")

    # Single-window cases: baseline 'first_window' or short recordings <= window_samples
    if strategy == "first_window" or total <= window_samples:
        fixed, was_padded, _ = pad_or_trim_waveform(arr, target_samples=window_samples, mode=pad_mode)
        valid_samples = min(total, window_samples)
        return [
            AasistWindow(
                window_index=0,
                start_sample=0,
                end_sample=valid_samples,
                start_sec=0.0,
                end_sec=round(valid_samples / float(sample_rate), 4),
                valid_samples=valid_samples,
                valid_fraction=round(valid_samples / float(window_samples), 4),
                was_padded=was_padded,
                is_tail_window=False,
                waveform=fixed,
            )
        ]

    if strategy == "non_overlapping":
        hop = window_samples
    else:
        if not (0.0 < overlap_ratio < 1.0):
            raise AudioValidationError("overlap_ratio must be strictly between 0.0 and 1.0.")
        hop = max(1, int(round(window_samples * (1.0 - overlap_ratio))))

    windows: list[AasistWindow] = []
    start = 0
    max_covered_end = 0
    while start + window_samples <= total and len(windows) < max_windows:
        end = start + window_samples
        chunk = np.ascontiguousarray(arr[start:end], dtype=np.float32)
        windows.append(
            AasistWindow(
                window_index=len(windows),
                start_sample=start,
                end_sample=end,
                start_sec=round(start / float(sample_rate), 4),
                end_sec=round(end / float(sample_rate), 4),
                valid_samples=window_samples,
                valid_fraction=1.0,
                was_padded=False,
                is_tail_window=False,
                waveform=chunk,
            )
        )
        max_covered_end = max(max_covered_end, end)
        start += hop

    # Handle final partial remainder beyond max_covered_end if within max_windows cap
    if max_covered_end < total and tail_mode != "skip" and len(windows) < max_windows:
        if tail_mode == "end_aligned":
            tail_start = max(0, total - window_samples)
            if not windows or tail_start != windows[-1].start_sample:
                chunk = np.ascontiguousarray(arr[tail_start:total], dtype=np.float32)
                windows.append(
                    AasistWindow(
                        window_index=len(windows),
                        start_sample=tail_start,
                        end_sample=total,
                        start_sec=round(tail_start / float(sample_rate), 4),
                        end_sec=round(total / float(sample_rate), 4),
                        valid_samples=chunk.shape[0],
                        valid_fraction=round(chunk.shape[0] / float(window_samples), 4),
                        was_padded=chunk.shape[0] < window_samples,
                        is_tail_window=True,
                        waveform=chunk,
                    )
                )
        else:
            # repeat_pad: slice only uncovered remainder from max_covered_end
            rem = np.ascontiguousarray(arr[max_covered_end:total], dtype=np.float32)
            padded_tail, was_padded, _ = pad_or_trim_waveform(
                rem, target_samples=window_samples, mode=pad_mode
            )
            windows.append(
                AasistWindow(
                    window_index=len(windows),
                    start_sample=max_covered_end,
                    end_sample=total,
                    start_sec=round(max_covered_end / float(sample_rate), 4),
                    end_sec=round(total / float(sample_rate), 4),
                    valid_samples=int(rem.shape[0]),
                    valid_fraction=round(rem.shape[0] / float(window_samples), 4),
                    was_padded=was_padded,
                    is_tail_window=True,
                    waveform=padded_tail,
                )
            )

    return windows


def _finalize_preprocessed(
    samples_2d: np.ndarray,
    *,
    orig_sr: int,
    orig_ch: int,
    source_format: str,
    target_sample_rate: int,
    target_samples: int,
    pad_mode: PadMode,
    min_duration_sec: float,
    max_duration_sec: float | None,
    dropped_trailing_bytes: int = 0,
    include_aasist_window: bool = True,
) -> PreprocessedAudio:
    """Shared mono, resample, normalize, duration check, and optional AASIST framing."""
    mono = to_mono(samples_2d)
    resampled = resample_audio(mono, orig_sr, target_sample_rate=target_sample_rate)
    normalized = normalize_waveform(resampled)

    duration_sec = normalized.shape[0] / float(target_sample_rate)
    min_samples = math.ceil(min_duration_sec * target_sample_rate) if min_duration_sec > 0 else 1
    if normalized.shape[0] < min_samples:
        raise AudioValidationError(
            f"Insufficient audio duration: got {duration_sec:.3f}s ({normalized.shape[0]} samples "
            f"at {target_sample_rate} Hz), minimum required is {min_duration_sec:.3f}s ({min_samples} samples)."
        )
    if max_duration_sec is not None and duration_sec > max_duration_sec:
        raise AudioValidationError(
            f"Audio duration ({duration_sec:.2f}s) exceeds maximum allowed {max_duration_sec:.1f}s."
        )

    if include_aasist_window:
        aasist_input, was_padded, was_trimmed = pad_or_trim_waveform(
            normalized, target_samples=target_samples, mode=pad_mode
        )
    else:
        aasist_input, was_padded, was_trimmed = None, False, False

    return PreprocessedAudio(
        waveform=normalized,
        aasist_input=aasist_input,
        sample_rate=target_sample_rate,
        original_sample_rate=orig_sr,
        original_channels=orig_ch,
        original_samples=int(normalized.shape[0]),
        duration_sec=duration_sec,
        source_format=source_format,
        was_padded=was_padded,
        was_trimmed=was_trimmed,
        dropped_trailing_bytes=dropped_trailing_bytes,
    )


def preprocess_audio(
    audio_bytes: bytes | bytearray | memoryview,
    *,
    audio_format: AudioFormat = "auto",
    sample_rate: int = TARGET_SAMPLE_RATE,
    channels: int = 1,
    target_sample_rate: int = TARGET_SAMPLE_RATE,
    target_samples: int = AASIST_TARGET_SAMPLES,
    pad_mode: PadMode = "repeat",
    min_duration_sec: float = DEFAULT_MIN_DURATION_SEC,
    strict_pcm_alignment: bool = False,
) -> PreprocessedAudio:
    """Validate, decode, mono-convert, resample, normalize, and frame WAV or raw PCM audio bytes.

    Preserves the natural-length normalized 16 kHz mono ``waveform`` while also
    producing ``aasist_input`` padded or trimmed to ``target_samples`` (64,600).
    """
    if audio_format not in ("auto", "wav", "pcm"):
        raise AudioValidationError(
            f"Unsupported audio_format '{audio_format}'; expected 'auto', 'wav', or 'pcm'."
        )
    if isinstance(min_duration_sec, bool) or not isinstance(min_duration_sec, (int, float)):
        raise AudioValidationError("min_duration_sec must be a non-negative number.")
    if min_duration_sec < 0:
        raise AudioValidationError("min_duration_sec cannot be negative.")
    _validate_positive_int(target_sample_rate, "target_sample_rate", MAX_SAMPLE_RATE)
    _validate_positive_int(target_samples, "target_samples", MAX_SAMPLE_RATE * 60)

    data = _ensure_bytes(audio_bytes)

    resolved_format: Literal["wav", "pcm"]
    if audio_format == "auto":
        if _is_wav_header(data):
            resolved_format = "wav"
        else:
            unsupported = _detect_unsupported_container(data)
            if unsupported is not None:
                raise AudioValidationError(
                    f"Unsupported audio format '{unsupported}'. Only WAV and raw 16-bit PCM are supported."
                )
            resolved_format = "pcm"
    else:
        resolved_format = audio_format

    dropped_trailing_bytes = 0
    if resolved_format == "wav":
        samples_2d, orig_sr, orig_ch = decode_wav_bytes(data)
    else:
        samples_2d, orig_sr, orig_ch, dropped_trailing_bytes = decode_pcm16_bytes(
            data,
            sample_rate=sample_rate,
            channels=channels,
            strict_alignment=strict_pcm_alignment,
        )

    return _finalize_preprocessed(
        samples_2d,
        orig_sr=orig_sr,
        orig_ch=orig_ch,
        source_format=resolved_format,
        target_sample_rate=target_sample_rate,
        target_samples=target_samples,
        pad_mode=pad_mode,
        min_duration_sec=min_duration_sec,
        max_duration_sec=None,
        dropped_trailing_bytes=dropped_trailing_bytes,
    )


def preprocess_uploaded_audio(
    audio_bytes: bytes | bytearray | memoryview,
    *,
    audio_format: UploadAudioFormat = "auto",
    sample_rate: int = TARGET_SAMPLE_RATE,
    channels: int = 1,
    target_sample_rate: int = TARGET_SAMPLE_RATE,
    target_samples: int = AASIST_TARGET_SAMPLES,
    pad_mode: PadMode = "repeat",
    min_duration_sec: float = DEFAULT_MIN_DURATION_SEC,
    max_duration_sec: float = DEFAULT_MAX_DURATION_SEC,
    strict_pcm_alignment: bool = False,
    include_aasist_window: bool = True,
) -> PreprocessedAudio:
    """Preprocess uploaded browser/mobile audio (WAV, WebM/Opus, MP3, OGG, M4A, FLAC, or explicit PCM).

    Unlike raw streaming, ``audio_format='auto'`` never silently falls back to raw PCM
    for compressed or unrecognized arbitrary bytes.
    """
    valid_formats = ("auto", "wav", "webm", "mp3", "ogg", "m4a", "flac", "pcm")
    if audio_format not in valid_formats:
        raise AudioValidationError(
            f"Unsupported audio_format '{audio_format}'; expected one of {', '.join(valid_formats)}."
        )
    if isinstance(min_duration_sec, bool) or not isinstance(min_duration_sec, (int, float)) or min_duration_sec < 0:
        raise AudioValidationError("min_duration_sec must be a non-negative number.")
    if isinstance(max_duration_sec, bool) or not isinstance(max_duration_sec, (int, float)) or max_duration_sec <= 0:
        raise AudioValidationError("max_duration_sec must be positive.")

    _validate_positive_int(target_sample_rate, "target_sample_rate", MAX_SAMPLE_RATE)
    _validate_positive_int(target_samples, "target_samples", MAX_SAMPLE_RATE * 60)

    data = _ensure_bytes(audio_bytes)
    dropped_trailing_bytes = 0

    if audio_format == "pcm":
        samples_2d, orig_sr, orig_ch, dropped_trailing_bytes = decode_pcm16_bytes(
            data,
            sample_rate=sample_rate,
            channels=channels,
            strict_alignment=strict_pcm_alignment,
        )
        resolved_fmt = "pcm"
    elif audio_format == "wav":
        samples_2d, orig_sr, orig_ch = decode_wav_bytes(data)
        resolved_fmt = "wav"
    elif audio_format == "auto":
        if _is_wav_header(data):
            samples_2d, orig_sr, orig_ch = decode_wav_bytes(data)
            resolved_fmt = "wav"
        else:
            detected = _detect_compressed_container(data)
            if detected is None:
                raise AudioValidationError(
                    "Unrecognized or unsupported audio container. Upload WAV, WebM/Opus, MP3, OGG, "
                    "M4A, or FLAC, or set audio_format='pcm' for raw 16-bit PCM."
                )
            samples_2d, orig_sr, orig_ch, resolved_fmt = decode_container_bytes(
                data,
                expected_format=detected,
                max_duration_sec=max_duration_sec,
            )
    else:
        if _is_wav_header(data):
            raise AudioValidationError(f"Audio container mismatch: expected '{audio_format}', got 'wav'.")
        samples_2d, orig_sr, orig_ch, resolved_fmt = decode_container_bytes(
            data,
            expected_format=audio_format,
            max_duration_sec=max_duration_sec,
        )

    return _finalize_preprocessed(
        samples_2d,
        orig_sr=orig_sr,
        orig_ch=orig_ch,
        source_format=resolved_fmt,
        target_sample_rate=target_sample_rate,
        target_samples=target_samples,
        pad_mode=pad_mode,
        min_duration_sec=min_duration_sec,
        max_duration_sec=max_duration_sec,
        dropped_trailing_bytes=dropped_trailing_bytes,
        include_aasist_window=include_aasist_window,
    )
