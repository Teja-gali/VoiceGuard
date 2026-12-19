"""Tests for AASIST checkpoint verification, CPU inference, and detection API."""

from __future__ import annotations

import io
import math

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from app.config import settings
from app.main import create_app
from app.models.aasist import (
    ModelLoadError,
    load_aasist_model,
    resolve_checkpoint_path,
    verify_checkpoint_sha256,
)
from app.services.deepfake_service import DeepfakeService
from app.utils.audio import AASIST_TARGET_SAMPLES, AudioValidationError, preprocess_uploaded_audio
from tests.auth_test_helper import install_test_jwt_auth


def _make_pyav_container_bytes(
    *,
    container_format: str,
    codec: str,
    sample_rate: int = 48000,
    duration_sec: float = 1.5,
) -> bytes:
    """Encode an in-memory browser/compressed audio container (WebM/Opus, OGG, MP3, FLAC)."""
    import av

    num_samples = int(round(sample_rate * duration_sec))
    t = np.arange(num_samples, dtype=np.float64) / sample_rate
    mono = (0.35 * np.sin(2.0 * math.pi * 160.0 * t)).astype(np.float32)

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


def _make_speech_like_wav(
    sample_rate: int = 16000,
    duration_sec: float = 1.5,
    channels: int = 1,
) -> bytes:
    """Create a deterministic speech-band harmonic WAV buffer for CPU inference tests."""
    num_samples = int(round(sample_rate * duration_sec))
    t = np.arange(num_samples, dtype=np.float64) / sample_rate
    # Fundamental + harmonics + mild envelope modulation
    mono = (
        0.35 * np.sin(2.0 * math.pi * 140.0 * t)
        + 0.20 * np.sin(2.0 * math.pi * 280.0 * t)
        + 0.10 * np.sin(2.0 * math.pi * 560.0 * t)
    ) * (0.6 + 0.4 * np.sin(2.0 * math.pi * 3.0 * t))
    mono = mono.astype(np.float32)

    data = np.column_stack([mono] * channels) if channels > 1 else mono
    buf = io.BytesIO()
    sf.write(buf, data, sample_rate, subtype="PCM_16", format="WAV")
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Checkpoint existence, verification & architecture compatibility
# ---------------------------------------------------------------------------


def test_checkpoint_exists_and_matches_trusted_sha256():
    ckpt_path = resolve_checkpoint_path(settings.AASIST_CHECKPOINT_PATH)
    assert ckpt_path.is_file()
    assert ckpt_path.stat().st_size == 1281532

    digest = verify_checkpoint_sha256(ckpt_path, settings.AASIST_CHECKPOINT_SHA256)
    assert digest == settings.AASIST_CHECKPOINT_SHA256


def test_checkpoint_loader_rejects_bad_checksum_and_missing_file():
    ckpt_path = resolve_checkpoint_path(settings.AASIST_CHECKPOINT_PATH)
    with pytest.raises(ModelLoadError, match="SHA-256 mismatch"):
        load_aasist_model(ckpt_path, expected_sha256="0" * 64)

    with pytest.raises(ModelLoadError, match="not found"):
        load_aasist_model("app/models/aasist/does_not_exist.pth")


def test_aasist_architecture_loads_strictly_on_cpu():
    model = load_aasist_model(
        settings.AASIST_CHECKPOINT_PATH,
        device="cpu",
        expected_sha256=settings.AASIST_CHECKPOINT_SHA256,
    )
    assert model.training is False
    assert sum(p.numel() for p in model.parameters()) == 297866
    assert next(model.parameters()).device.type == "cpu"


# ---------------------------------------------------------------------------
# Service-level CPU inference
# ---------------------------------------------------------------------------


def test_deepfake_service_deterministic_cpu_inference():
    service = DeepfakeService()
    with pytest.raises(ModelLoadError):
        service.analyze_audio_bytes(_make_speech_like_wav())

    service.load()
    assert service.is_loaded is True

    wav_bytes = _make_speech_like_wav(sample_rate=16000, duration_sec=1.5, channels=1)
    res1 = service.analyze_audio_bytes(wav_bytes, filename="sample.wav")
    res2 = service.analyze_audio_bytes(wav_bytes, filename="sample.wav")

    assert res1["result"] in ("genuine", "spoof")
    assert math.isfinite(res1["raw_score"])
    assert math.isfinite(res1["spoof_logit"])
    assert res1["raw_score"] == res2["raw_score"]
    assert res1["spoof_logit"] == res2["spoof_logit"]
    expected_label = "genuine" if res1["raw_score"] >= res1["spoof_logit"] else "spoof"
    assert res1["result"] == expected_label
    assert res1["model"]["name"] == "AASIST"
    assert res1["model"]["device"] == "cpu"
    assert res1["model"]["input_window_samples"] == AASIST_TARGET_SAMPLES
    assert "ASVspoof2019" in res1["limitations"]

    service.unload()
    assert service.is_loaded is False


# ---------------------------------------------------------------------------
# FastAPI lifespan & REST endpoint POST /api/detection/analyze
# ---------------------------------------------------------------------------


def test_api_analyze_rejects_unauthenticated_before_inference():
    """Invalid Bearer tokens return 401/503 and unconfigured guest DB fails closed (503) before inference."""
    wav = _make_speech_like_wav()
    with TestClient(create_app()) as client:
        client.app.state.deepfake_service.unload()

        unauth = client.post(
            "/api/detection/analyze",
            files={"file": ("guest.wav", wav, "audio/wav")},
        )
        assert unauth.status_code == 503

        bad_tok = client.post(
            "/api/detection/analyze",
            headers={"Authorization": "Bearer invalid.jwt.token"},
            files={"file": ("guest.wav", wav, "audio/wav")},
        )
        assert bad_tok.status_code in (401, 503)


def test_api_analyze_valid_wav_and_lifespan_singleton():
    wav_48k_stereo = _make_speech_like_wav(sample_rate=48000, duration_sec=2.0, channels=2)

    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        headers = {"Authorization": f"Bearer {token}"}
        service_ref = client.app.state.deepfake_service
        assert service_ref.is_loaded is True
        model_id = id(service_ref._model)

        response = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("test_48k_stereo.wav", wav_48k_stereo, "audio/wav")},
        )
        assert response.status_code == 200
        body = response.json()

        # Model was NOT reloaded per request
        assert id(client.app.state.deepfake_service._model) == model_id

        assert body["result"] in ("genuine", "spoof")
        assert isinstance(body["raw_score"], float)
        assert isinstance(body["spoof_logit"], float)
        assert isinstance(body["logit_margin"], float)
        assert "raw_score" in body["score_interpretation"]
        assert "confidence" in body["score_interpretation"].lower()
        assert body["processing_time_ms"] > 0
        assert body["model"]["name"] == "AASIST"
        assert body["model"]["device"] == "cpu"
        assert body["model"]["checkpoint_revision"] == settings.AASIST_CHECKPOINT_REV
        assert body["audio_metadata"]["filename"] == "test_48k_stereo.wav"
        assert body["audio_metadata"]["source_format"] == "wav"
        assert body["audio_metadata"]["original_sample_rate"] == 48000
        assert body["audio_metadata"]["processed_sample_rate"] == 16000
        assert body["audio_metadata"]["original_channels"] == 2
        assert body["audio_metadata"]["was_padded"] is True
        assert "ASVspoof2019" in body["limitations"]


def test_api_analyze_empty_invalid_oversized_and_unavailable():
    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        headers = {"Authorization": f"Bearer {token}"}

        # Empty file
        empty_resp = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("empty.wav", b"", "audio/wav")},
        )
        assert empty_resp.status_code == 400
        assert "empty" in empty_resp.json()["detail"].lower()

        # Invalid / corrupted audio
        corrupt_resp = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("corrupt.wav", b"not-a-valid-wav-file" * 100, "audio/wav")},
        )
        assert corrupt_resp.status_code == 400

        # Valid 16 kHz raw PCM when explicitly specified
        pcm_samples = (np.sin(np.linspace(0, 100, 16000)) * 12000).astype("<i2").tobytes()
        pcm_resp = client.post(
            "/api/detection/analyze?audio_format=pcm&sample_rate=16000&channels=1",
            headers=headers,
            files={"file": ("android_stream.pcm", pcm_samples, "application/octet-stream")},
        )
        assert pcm_resp.status_code == 200
        assert pcm_resp.json()["audio_metadata"]["source_format"] == "pcm"

        # Oversized upload
        oversized = b"0" * (settings.MAX_AUDIO_UPLOAD_BYTES + 1)
        large_resp = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("huge.wav", oversized, "audio/wav")},
        )
        assert large_resp.status_code == 413

        # Unavailable model returns 503 cleanly
        client.app.state.deepfake_service.unload()
        unavail_resp = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("valid.wav", _make_speech_like_wav(), "audio/wav")},
        )
        assert unavail_resp.status_code == 503


@pytest.mark.parametrize(
    "container_fmt,codec,filename,mime,expected_fmt",
    [
        ("webm", "libopus", "recording_browser.webm", "audio/webm", "webm"),
        ("ogg", "libopus", "voice_note.ogg", "audio/ogg", "ogg"),
        ("mp3", "libmp3lame", "upload.mp3", "audio/mpeg", "mp3"),
        ("flac", "flac", "lossless.flac", "audio/flac", "flac"),
    ],
)
def test_api_analyze_browser_compressed_formats(
    container_fmt, codec, filename, mime, expected_fmt
):
    payload = _make_pyav_container_bytes(
        container_format=container_fmt,
        codec=codec,
        sample_rate=48000 if codec == "libopus" else 44100,
        duration_sec=1.5,
    )

    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        resp = client.post(
            "/api/detection/analyze",
            headers={"Authorization": f"Bearer {token}"},
            files={"file": (filename, payload, mime)},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["result"] in ("genuine", "spoof")
        assert body["audio_metadata"]["source_format"] == expected_fmt
        assert body["audio_metadata"]["processed_sample_rate"] == 16000
        assert body["audio_metadata"]["duration_sec"] >= 1.0


def test_compressed_audio_never_silently_interpreted_as_pcm_and_validation_guards():
    webm_bytes = _make_pyav_container_bytes(
        container_format="webm", codec="libopus", sample_rate=48000, duration_sec=1.0
    )

    # Mismatched container query parameter rejects WebM if wav is requested
    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        headers = {"Authorization": f"Bearer {token}"}

        mismatch_resp = client.post(
            "/api/detection/analyze?audio_format=wav",
            headers=headers,
            files={"file": ("recording.webm", webm_bytes, "audio/webm")},
        )
        assert mismatch_resp.status_code == 400

        # Arbitrary non-container bytes in auto mode must NOT silently decode as raw PCM
        garbage_resp = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("noise.bin", b"\x12\x34\x56\x78" * 5000, "application/octet-stream")},
        )
        assert garbage_resp.status_code == 400
        assert "pcm" in garbage_resp.json()["detail"].lower()

        # Truncated/corrupted WebM header rejected cleanly
        corrupt_webm = webm_bytes[:24]
        corrupt_resp = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("broken.webm", corrupt_webm, "audio/webm")},
        )
        assert corrupt_resp.status_code == 400

    # Max-duration guard prevents decompression bombs / oversized durations
    with pytest.raises(AudioValidationError, match="exceeds maximum allowed"):
        preprocess_uploaded_audio(webm_bytes, audio_format="auto", max_duration_sec=0.5)


def test_api_cors_preflight_allows_vite_origin():
    with TestClient(create_app()) as client:
        preflight = client.options(
            "/api/detection/analyze",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "POST",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == "http://localhost:5173"

