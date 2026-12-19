"""Tests for ECAPA-TDNN loading, speaker verification service, and /api/speaker/verify."""

from __future__ import annotations

import io
import math

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from app.config import settings
from app.main import create_app
from app.models.ecapa import EcapaLoadError, load_ecapa_model
from app.services.speaker_service import SpeakerService
from app.utils.audio import AASIST_TARGET_SAMPLES, preprocess_uploaded_audio
from tests.auth_test_helper import install_test_jwt_auth


def _make_voice_like_wav(
    *,
    f0_hz: float = 135.0,
    sample_rate: int = 16000,
    duration_sec: float = 2.0,
    channels: int = 1,
    amplitude: float = 0.35,
) -> bytes:
    """Create a deterministic speech-band harmonic WAV fixture for unit/API testing."""
    num_samples = int(round(sample_rate * duration_sec))
    t = np.arange(num_samples, dtype=np.float64) / sample_rate
    mono = amplitude * (
        0.55 * np.sin(2.0 * math.pi * f0_hz * t)
        + 0.30 * np.sin(2.0 * math.pi * (2.0 * f0_hz) * t)
        + 0.15 * np.sin(2.0 * math.pi * (3.0 * f0_hz) * t)
    ) * (0.65 + 0.35 * np.sin(2.0 * math.pi * 2.5 * t))
    mono = mono.astype(np.float32)
    data = np.column_stack([mono] * channels) if channels > 1 else mono
    buf = io.BytesIO()
    sf.write(buf, data, sample_rate, subtype="PCM_16", format="WAV")
    return buf.getvalue()


def _make_pyav_bytes(
    *,
    container_format: str,
    codec: str,
    f0_hz: float = 135.0,
    sample_rate: int = 48000,
    duration_sec: float = 2.0,
) -> bytes:
    """Create compressed browser/upload audio (WebM/Opus, MP3, OGG, FLAC) via PyAV."""
    import av

    num_samples = int(round(sample_rate * duration_sec))
    t = np.arange(num_samples, dtype=np.float64) / sample_rate
    mono = (0.35 * np.sin(2.0 * math.pi * f0_hz * t) + 0.15 * np.sin(2.0 * math.pi * 2.0 * f0_hz * t)).astype(np.float32)

    buf = io.BytesIO()
    with av.open(buf, mode="w", format=container_format) as container:
        stream = container.add_stream(codec, rate=sample_rate)
        layout = stream.layout.name if stream.layout else "mono"
        channels = stream.channels or 1
        planar = np.tile(mono, (channels, 1)) if channels > 1 else mono[None, :]
        frame = av.AudioFrame.from_ndarray(planar, format="fltp", layout=layout)
        frame.sample_rate = sample_rate
        for packet in stream.encode(frame):
            container.mux(packet)
        for packet in stream.encode(None):
            container.mux(packet)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Checkpoint verification & offline loading
# ---------------------------------------------------------------------------


def test_ecapa_model_loads_offline_with_verified_checksums():
    model = load_ecapa_model(
        settings.ECAPA_MODEL_DIR,
        device="cpu",
        embedding_sha256=settings.ECAPA_EMBEDDING_SHA256,
        classifier_sha256=settings.ECAPA_CLASSIFIER_SHA256,
    )
    assert model.training is False


def test_ecapa_loader_rejects_bad_checksum_and_missing_dir():
    with pytest.raises(EcapaLoadError, match="SHA-256 mismatch"):
        load_ecapa_model(
            settings.ECAPA_MODEL_DIR,
            embedding_sha256="0" * 64,
        )

    with pytest.raises(EcapaLoadError, match="not found"):
        load_ecapa_model("app/models/ecapa_nonexistent")


# ---------------------------------------------------------------------------
# Preprocessing without AASIST-specific 64,600 padding
# ---------------------------------------------------------------------------


def test_preprocess_for_ecapa_skips_aasist_window_padding():
    long_wav = _make_voice_like_wav(sample_rate=16000, duration_sec=5.0)
    prep_long = preprocess_uploaded_audio(
        long_wav,
        audio_format="wav",
        min_duration_sec=0.5,
        include_aasist_window=False,
    )
    assert prep_long.aasist_input is None
    assert prep_long.was_padded is False
    assert prep_long.was_trimmed is False
    assert prep_long.original_samples == 80000
    assert prep_long.original_samples > AASIST_TARGET_SAMPLES

    short_wav = _make_voice_like_wav(sample_rate=16000, duration_sec=1.0)
    prep_short = preprocess_uploaded_audio(
        short_wav,
        audio_format="wav",
        min_duration_sec=0.5,
        include_aasist_window=False,
    )
    assert prep_short.aasist_input is None
    assert prep_short.was_padded is False
    assert prep_short.original_samples == 16000


# ---------------------------------------------------------------------------
# Service-level CPU verification & error handling
# ---------------------------------------------------------------------------


def test_speaker_service_verify_and_validation_guards():
    service = SpeakerService()
    wav_a = _make_voice_like_wav(f0_hz=140.0, duration_sec=1.5)
    wav_b = _make_voice_like_wav(f0_hz=260.0, duration_sec=2.0)

    with pytest.raises(EcapaLoadError):
        service.verify_speakers(wav_a, wav_b)

    service.load()
    assert service.is_loaded is True

    # Identical waveforms should yield ~1.0 cosine similarity and same_speaker
    same_res = service.verify_speakers(wav_a, wav_a, filename1="a1.wav", filename2="a2.wav")
    assert same_res["result"] == "same_speaker"
    assert same_res["verified"] is True
    assert same_res["cosine_similarity"] >= 0.99
    assert same_res["threshold"] == settings.ECAPA_SIMILARITY_THRESHOLD
    assert same_res["embedding_dimension"] == 192
    assert same_res["processing_time_ms"] > 0
    assert "not a calibrated" in same_res["score_interpretation"].lower()
    assert "voxceleb" in same_res["limitations"].lower()

    # Deterministic repeat call
    same_res_2 = service.verify_speakers(wav_a, wav_a)
    assert same_res["cosine_similarity"] == same_res_2["cosine_similarity"]

    # Silence rejected cleanly
    silent_buf = io.BytesIO()
    sf.write(silent_buf, np.zeros(16000, dtype=np.float32), 16000, subtype="PCM_16", format="WAV")
    with pytest.raises(Exception, match="silence"):
        service.verify_speakers(wav_a, silent_buf.getvalue())

    service.unload()
    assert service.is_loaded is False


# ---------------------------------------------------------------------------
# FastAPI lifespan & POST /api/speaker/verify endpoint
# ---------------------------------------------------------------------------


def test_api_speaker_verify_rejects_unauthenticated_before_inference():
    """Guest calls without an active quota DB or with invalid tokens are rejected before inference."""
    wav_ref = _make_voice_like_wav(f0_hz=140.0, duration_sec=1.5)
    with TestClient(create_app()) as client:
        client.app.state.speaker_service.unload()
        resp = client.post(
            "/api/speaker/verify",
            files={
                "file1": ("a.wav", wav_ref, "audio/wav"),
                "file2": ("b.wav", wav_ref, "audio/wav"),
            },
        )
        assert resp.status_code == 503
        bad = client.post(
            "/api/speaker/verify",
            headers={"Authorization": "Bearer invalid.jwt.token"},
            files={
                "file1": ("a.wav", wav_ref, "audio/wav"),
                "file2": ("b.wav", wav_ref, "audio/wav"),
            },
        )
        assert bad.status_code in (401, 503)


def test_api_speaker_verify_and_simultaneous_aasist_lifespan():
    wav_ref = _make_voice_like_wav(f0_hz=140.0, sample_rate=48000, duration_sec=2.0, channels=2)
    webm_test = _make_pyav_bytes(container_format="webm", codec="libopus", f0_hz=140.0, sample_rate=48000, duration_sec=2.0)

    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        headers = {"Authorization": f"Bearer {token}"}

        # Both models loaded once on startup
        assert client.app.state.deepfake_service.is_loaded is True
        assert client.app.state.speaker_service.is_loaded is True
        ecapa_id = id(client.app.state.speaker_service._model)

        resp = client.post(
            "/api/speaker/verify",
            headers=headers,
            files={
                "file1": ("ref_48k.wav", wav_ref, "audio/wav"),
                "file2": ("mic_test.webm", webm_test, "audio/webm"),
            },
        )
        assert resp.status_code == 200
        assert id(client.app.state.speaker_service._model) == ecapa_id

        body = resp.json()
        assert body["result"] in ("same_speaker", "different_speaker")
        assert isinstance(body["verified"], bool)
        assert -1.0 <= body["cosine_similarity"] <= 1.0
        assert body["threshold"] == settings.ECAPA_SIMILARITY_THRESHOLD
        assert body["embedding_dimension"] == 192
        assert body["processing_time_ms"] > 0
        assert body["model"]["name"] == "ECAPA-TDNN"
        assert body["model"]["device"] == "cpu"
        assert body["audio1_metadata"]["source_format"] == "wav"
        assert body["audio1_metadata"]["original_sample_rate"] == 48000
        assert body["audio1_metadata"]["processed_sample_rate"] == 16000
        assert body["audio1_metadata"]["original_channels"] == 2
        assert body["audio2_metadata"]["source_format"] == "webm"
        assert body["audio2_metadata"]["processed_sample_rate"] == 16000

        # Ensure AASIST endpoint still works cleanly alongside ECAPA
        aasist_resp = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("check.wav", wav_ref, "audio/wav")},
        )
        assert aasist_resp.status_code == 200


@pytest.mark.parametrize(
    "fmt,codec,ext,mime",
    [
        ("mp3", "libmp3lame", "mp3", "audio/mpeg"),
        ("ogg", "libopus", "ogg", "audio/ogg"),
        ("flac", "flac", "flac", "audio/flac"),
    ],
)
def test_api_speaker_verify_various_audio_formats(fmt, codec, ext, mime):
    wav_ref = _make_voice_like_wav(sample_rate=16000, duration_sec=1.5)
    other = _make_pyav_bytes(
        container_format=fmt,
        codec=codec,
        sample_rate=48000 if codec == "libopus" else 44100,
        duration_sec=1.5,
    )
    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        resp = client.post(
            "/api/speaker/verify",
            headers={"Authorization": f"Bearer {token}"},
            files={
                "file1": ("ref.wav", wav_ref, "audio/wav"),
                "file2": (f"sample.{ext}", other, mime),
            },
        )
        assert resp.status_code == 200
        assert resp.json()["audio2_metadata"]["source_format"] == fmt


def test_api_speaker_verify_rejects_empty_invalid_silence_short_oversized_and_unavailable():
    valid_wav = _make_voice_like_wav(sample_rate=16000, duration_sec=1.5)
    short_wav = _make_voice_like_wav(sample_rate=16000, duration_sec=0.15)  # < 0.5s min
    silent_buf = io.BytesIO()
    sf.write(silent_buf, np.zeros(16000, dtype=np.float32), 16000, subtype="PCM_16", format="WAV")
    pcm_valid = (np.sin(np.linspace(0, 120, 16000)) * 10000).astype("<i2").tobytes()

    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        headers = {"Authorization": f"Bearer {token}"}

        # Empty file
        r_empty = client.post(
            "/api/speaker/verify",
            headers=headers,
            files={
                "file1": ("empty.wav", b"", "audio/wav"),
                "file2": ("valid.wav", valid_wav, "audio/wav"),
            },
        )
        assert r_empty.status_code == 400

        # Invalid audio
        r_bad = client.post(
            "/api/speaker/verify",
            headers=headers,
            files={
                "file1": ("valid.wav", valid_wav, "audio/wav"),
                "file2": ("corrupt.wav", b"not-audio" * 200, "audio/wav"),
            },
        )
        assert r_bad.status_code == 400

        # Silence
        r_silence = client.post(
            "/api/speaker/verify",
            headers=headers,
            files={
                "file1": ("valid.wav", valid_wav, "audio/wav"),
                "file2": ("silent.wav", silent_buf.getvalue(), "audio/wav"),
            },
        )
        assert r_silence.status_code == 400
        assert "silence" in r_silence.json()["detail"].lower()

        # Short audio (< 0.5s)
        r_short = client.post(
            "/api/speaker/verify",
            headers=headers,
            files={
                "file1": ("short.wav", short_wav, "audio/wav"),
                "file2": ("valid.wav", valid_wav, "audio/wav"),
            },
        )
        assert r_short.status_code == 400
        assert "insufficient" in r_short.json()["detail"].lower()

        # Explicit raw Android PCM works too
        r_pcm = client.post(
            "/api/speaker/verify?audio2_format=pcm&sample_rate2=16000&channels2=1",
            headers=headers,
            files={
                "file1": ("valid.wav", valid_wav, "audio/wav"),
                "file2": ("android.pcm", pcm_valid, "application/octet-stream"),
            },
        )
        assert r_pcm.status_code == 200
        assert r_pcm.json()["audio2_metadata"]["source_format"] == "pcm"

        # Oversized file
        oversized = b"0" * (settings.MAX_AUDIO_UPLOAD_BYTES + 1)
        r_big = client.post(
            "/api/speaker/verify",
            headers=headers,
            files={
                "file1": ("huge.wav", oversized, "audio/wav"),
                "file2": ("valid.wav", valid_wav, "audio/wav"),
            },
        )
        assert r_big.status_code == 413

        # Unavailable model -> 503
        client.app.state.speaker_service.unload()
        r_unavail = client.post(
            "/api/speaker/verify",
            headers=headers,
            files={
                "file1": ("a.wav", valid_wav, "audio/wav"),
                "file2": ("b.wav", valid_wav, "audio/wav"),
            },
        )
        assert r_unavail.status_code == 503
