"""Tests for Phase 8 Combined AASIST + ECAPA-TDNN analysis."""

from __future__ import annotations

import asyncio
import io
import math
from unittest.mock import MagicMock

import httpx
import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from app.config import settings
from app.main import create_app
from app.services.combined_service import CombinedService, evaluate_combined_assessment
from app.services.deepfake_service import DeepfakeInferenceError
from app.services.speaker_service import SpeakerVerificationError
from app.utils.audio import AASIST_TARGET_SAMPLES
from tests.auth_test_helper import install_test_jwt_auth


def _make_voice_wav(
    *,
    f0_hz: float = 140.0,
    sample_rate: int = 16000,
    duration_sec: float = 1.5,
    channels: int = 1,
) -> bytes:
    """Create a deterministic speech-band WAV fixture for API/unit testing."""
    num_samples = int(round(sample_rate * duration_sec))
    t = np.arange(num_samples, dtype=np.float64) / sample_rate
    mono = 0.35 * (
        0.55 * np.sin(2.0 * math.pi * f0_hz * t)
        + 0.30 * np.sin(2.0 * math.pi * (2.0 * f0_hz) * t)
        + 0.15 * np.sin(2.0 * math.pi * (3.0 * f0_hz) * t)
    ) * (0.65 + 0.35 * np.sin(2.0 * math.pi * 2.5 * t))
    mono = mono.astype(np.float32)
    data = np.column_stack([mono] * channels) if channels > 1 else mono
    buf = io.BytesIO()
    sf.write(buf, data, sample_rate, subtype="PCM_16", format="WAV")
    return buf.getvalue()


def _make_webm_opus(duration_sec: float = 1.5, sample_rate: int = 48000) -> bytes:
    import av

    num_samples = int(round(sample_rate * duration_sec))
    t = np.arange(num_samples, dtype=np.float64) / sample_rate
    mono = (0.35 * np.sin(2.0 * math.pi * 150.0 * t)).astype(np.float32)

    buf = io.BytesIO()
    with av.open(buf, mode="w", format="webm") as container:
        stream = container.add_stream("libopus", rate=sample_rate)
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
# Mocked / Pure Unit Tests — Combined Decision Engine & Failure Modes ONLY
# (Clearly separated from real pretrained model validation)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "ref_auth,susp_auth,spk_pred,expected_code,expected_risk",
    [
        ("genuine", "genuine", "same_speaker", "low_apparent_risk", "low"),
        ("genuine", "genuine", "different_speaker", "speaker_mismatch", "medium"),
        ("genuine", "spoof", "same_speaker", "possible_voice_cloning", "high"),
        ("genuine", "spoof", "different_speaker", "suspected_synthetic_audio", "high"),
    ],
)
def test_decision_engine_all_four_genuine_reference_combinations(
    ref_auth, susp_auth, spk_pred, expected_code, expected_risk
):
    out = evaluate_combined_assessment(
        reference_result=ref_auth,
        suspected_result=susp_auth,
        speaker_result=spk_pred,
    )
    assert out["reference_reliable"] is True
    assert out["reference_reliability_warning"] is None
    assert out["identity_conclusion_trusted"] is True
    assert out["assessment_code"] == expected_code
    assert out["risk_level"] == expected_risk


@pytest.mark.parametrize("susp_auth", ["genuine", "spoof"])
@pytest.mark.parametrize("spk_pred", ["same_speaker", "different_speaker"])
def test_decision_engine_spoof_reference_marks_unreliable_withholds_trust(susp_auth, spk_pred):
    out = evaluate_combined_assessment(
        reference_result="spoof",
        suspected_result=susp_auth,
        speaker_result=spk_pred,
    )
    assert out["reference_reliable"] is False
    assert out["identity_conclusion_trusted"] is False
    assert out["assessment_code"] == "unreliable_reference"
    assert out["risk_level"] == "untrusted_reference"
    assert out["reference_reliability_warning"] is not None
    assert "spoof" in out["reference_reliability_warning"].lower()


def test_combined_service_with_mocked_model_outputs_reuses_single_pass_preprocessing():
    """Unit test using mocked model outputs to verify single-pass orchestration & decision wiring."""
    mock_df = MagicMock()
    mock_df.is_loaded = True
    mock_df.analyze_preprocessed.side_effect = [
        {
            "result": "genuine",
            "raw_score": 4.2,
            "spoof_logit": -5.1,
            "logit_margin": 9.3,
            "score_interpretation": "raw_score interp",
            "processing_time_ms": 110.0,
            "model": {
                "name": "AASIST",
                "version": "ASVspoof2019-LA",
                "checkpoint_revision": "rev-a",
                "device": "cpu",
                "input_window_samples": AASIST_TARGET_SAMPLES,
            },
        },
        {
            "result": "spoof",
            "raw_score": -3.1,
            "spoof_logit": 2.8,
            "logit_margin": -5.9,
            "score_interpretation": "raw_score interp",
            "processing_time_ms": 105.0,
            "model": {
                "name": "AASIST",
                "version": "ASVspoof2019-LA",
                "checkpoint_revision": "rev-a",
                "device": "cpu",
                "input_window_samples": AASIST_TARGET_SAMPLES,
            },
        },
    ]

    mock_spk = MagicMock()
    mock_spk.is_loaded = True
    mock_spk.min_duration_sec = 0.5
    mock_spk.min_rms_energy = 1e-4
    mock_spk.verify_preprocessed.return_value = {
        "result": "same_speaker",
        "verified": True,
        "cosine_similarity": 0.68,
        "threshold": 0.25,
        "score_interpretation": "ecapa interp",
        "embedding_dimension": 192,
        "processing_time_ms": 200.0,
        "model": {
            "name": "ECAPA-TDNN",
            "version": "spkrec-ecapa-voxceleb",
            "checkpoint_revision": "rev-e",
            "device": "cpu",
            "license": "Apache-2.0",
        },
    }

    svc = CombinedService(mock_df, mock_spk)
    wav1 = _make_voice_wav(duration_sec=1.5)
    wav2 = _make_voice_wav(duration_sec=6.0)
    res = svc.analyze_combined(wav1, wav2, filename1="ref.wav", filename2="susp.wav")

    assert mock_df.analyze_preprocessed.call_count == 2
    assert mock_spk.verify_preprocessed.call_count == 1
    assert res["assessment_code"] == "possible_voice_cloning"
    assert res["risk_level"] == "high"
    assert res["audio2_metadata"]["was_trimmed"] is True
    assert res["audio2_metadata"]["total_samples"] == 96000
    assert res["audio2_metadata"]["aasist_analyzed_samples"] == AASIST_TARGET_SAMPLES
    assert math.isclose(res["audio2_metadata"]["aasist_analyzed_duration_sec"], 4.0375, rel_tol=1e-4)


# ---------------------------------------------------------------------------
# Real Pretrained AASIST + ECAPA API Integration Tests
# ---------------------------------------------------------------------------


def test_api_combined_rejects_unauthenticated_before_inference():
    """Guest calls without an active quota DB or with invalid tokens are rejected before inference."""
    wav = _make_voice_wav(duration_sec=1.5)
    with TestClient(create_app()) as client:
        client.app.state.deepfake_service.unload()
        r_unauth = client.post(
            "/api/analysis/combined",
            files={
                "file1": ("r.wav", wav, "audio/wav"),
                "file2": ("s.wav", wav, "audio/wav"),
            },
        )
        assert r_unauth.status_code == 503
        r_bad = client.post(
            "/api/analysis/combined",
            headers={"Authorization": "Bearer invalid.jwt.token"},
            files={
                "file1": ("r.wav", wav, "audio/wav"),
                "file2": ("s.wav", wav, "audio/wav"),
            },
        )
        assert r_bad.status_code in (401, 503)


def test_api_combined_real_models_reuse_singletons_and_disclose_window():
    wav_short = _make_voice_wav(f0_hz=145.0, sample_rate=48000, duration_sec=2.0, channels=2)
    wav_long = _make_voice_wav(f0_hz=145.0, sample_rate=16000, duration_sec=6.0, channels=1)

    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        aasist_id = id(client.app.state.deepfake_service._model)
        ecapa_id = id(client.app.state.speaker_service._model)

        resp = client.post(
            "/api/analysis/combined",
            headers={"Authorization": f"Bearer {token}"},
            files={
                "file1": ("ref_short_48k.wav", wav_short, "audio/wav"),
                "file2": ("susp_long_6s.wav", wav_long, "audio/wav"),
            },
        )
        assert resp.status_code == 200
        body = resp.json()

        # No duplicate model reloads
        assert id(client.app.state.deepfake_service._model) == aasist_id
        assert id(client.app.state.speaker_service._model) == ecapa_id

        assert body["reference_authenticity"]["result"] in ("genuine", "spoof")
        assert body["suspected_authenticity"]["result"] in ("genuine", "spoof")
        assert body["speaker_verification"]["result"] in ("same_speaker", "different_speaker")
        assert body["assessment_basis"] == "rule_based_combination_of_model_predictions"
        assert "64,600" in body["limitations"]

        # Disclosed total vs AASIST analyzed window for 6.0s audio
        assert body["audio2_metadata"]["total_duration_sec"] == 6.0
        assert body["audio2_metadata"]["was_trimmed"] is True
        assert body["audio2_metadata"]["aasist_analyzed_samples"] == AASIST_TARGET_SAMPLES
        assert body["audio2_metadata"]["aasist_analyzed_duration_sec"] == 4.0375
        assert body["processing_times_ms"]["total_ms"] > 0


def test_api_combined_compressed_webm_and_pcm_formats():
    wav_ref = _make_voice_wav(sample_rate=16000, duration_sec=1.5)
    webm_susp = _make_webm_opus(duration_sec=1.5, sample_rate=48000)

    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        headers = {"Authorization": f"Bearer {token}"}

        resp = client.post(
            "/api/analysis/combined",
            headers=headers,
            files={
                "file1": ("ref.wav", wav_ref, "audio/wav"),
                "file2": ("mic_susp.webm", webm_susp, "audio/webm"),
            },
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["audio1_metadata"]["source_format"] == "wav"
        assert body["audio2_metadata"]["source_format"] == "webm"
        assert body["audio2_metadata"]["processed_sample_rate"] == 16000

        pcm_bytes = (np.sin(np.linspace(0, 120, 16000)) * 10000).astype("<i2").tobytes()
        resp_pcm = client.post(
            "/api/analysis/combined?audio1_format=pcm&sample_rate1=16000&channels1=1",
            headers=headers,
            files={
                "file1": ("android.pcm", pcm_bytes, "application/octet-stream"),
                "file2": ("susp.wav", wav_ref, "audio/wav"),
            },
        )
        assert resp_pcm.status_code == 200
        assert resp_pcm.json()["audio1_metadata"]["source_format"] == "pcm"


def test_api_combined_validation_missing_models_and_inference_errors():
    valid_wav = _make_voice_wav(duration_sec=1.5)
    short_wav = _make_voice_wav(duration_sec=0.15)
    silent_buf = io.BytesIO()
    sf.write(silent_buf, np.zeros(16000, dtype=np.float32), 16000, subtype="PCM_16", format="WAV")

    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        headers = {"Authorization": f"Bearer {token}"}

        # Invalid audio
        r_bad = client.post(
            "/api/analysis/combined",
            headers=headers,
            files={"file1": ("bad.wav", b"not-wav" * 100, "audio/wav"), "file2": ("ok.wav", valid_wav, "audio/wav")},
        )
        assert r_bad.status_code == 400

        # Silence
        r_sil = client.post(
            "/api/analysis/combined",
            headers=headers,
            files={"file1": ("ok.wav", valid_wav, "audio/wav"), "file2": ("sil.wav", silent_buf.getvalue(), "audio/wav")},
        )
        assert r_sil.status_code == 400
        assert "silence" in r_sil.json()["detail"].lower()

        # Short audio
        r_short = client.post(
            "/api/analysis/combined",
            headers=headers,
            files={"file1": ("short.wav", short_wav, "audio/wav"), "file2": ("ok.wav", valid_wav, "audio/wav")},
        )
        assert r_short.status_code == 400

        # Oversized file
        oversized = b"0" * (settings.MAX_AUDIO_UPLOAD_BYTES + 1)
        r_big = client.post(
            "/api/analysis/combined",
            headers=headers,
            files={"file1": ("huge.wav", oversized, "audio/wav"), "file2": ("ok.wav", valid_wav, "audio/wav")},
        )
        assert r_big.status_code == 413

        # Inference runtime failure -> explicit 500 error (never simulated safe)
        orig_analyze = client.app.state.deepfake_service.analyze_preprocessed
        client.app.state.deepfake_service.analyze_preprocessed = MagicMock(
            side_effect=DeepfakeInferenceError("Simulated AASIST tensor crash")
        )
        r_err_df = client.post(
            "/api/analysis/combined",
            headers=headers,
            files={"file1": ("a.wav", valid_wav, "audio/wav"), "file2": ("b.wav", valid_wav, "audio/wav")},
        )
        assert r_err_df.status_code == 500
        client.app.state.deepfake_service.analyze_preprocessed = orig_analyze

        orig_verify = client.app.state.speaker_service.verify_preprocessed
        client.app.state.speaker_service.verify_preprocessed = MagicMock(
            side_effect=SpeakerVerificationError("Simulated ECAPA crash")
        )
        r_err_spk = client.post(
            "/api/analysis/combined",
            headers=headers,
            files={"file1": ("a.wav", valid_wav, "audio/wav"), "file2": ("b.wav", valid_wav, "audio/wav")},
        )
        assert r_err_spk.status_code == 500
        client.app.state.speaker_service.verify_preprocessed = orig_verify

        # Missing ECAPA -> 503
        client.app.state.speaker_service.unload()
        r_no_ecapa = client.post(
            "/api/analysis/combined",
            headers=headers,
            files={"file1": ("a.wav", valid_wav, "audio/wav"), "file2": ("b.wav", valid_wav, "audio/wav")},
        )
        assert r_no_ecapa.status_code == 503

        # Missing AASIST -> 503
        client.app.state.deepfake_service.unload()
        r_no_aasist = client.post(
            "/api/analysis/combined",
            headers=headers,
            files={"file1": ("a.wav", valid_wav, "audio/wav"), "file2": ("b.wav", valid_wav, "audio/wav")},
        )
        assert r_no_aasist.status_code == 503


@pytest.mark.asyncio
async def test_api_combined_concurrent_requests():
    wav1 = _make_voice_wav(f0_hz=135.0, duration_sec=1.5)
    wav2 = _make_voice_wav(f0_hz=155.0, duration_sec=1.5)

    app = create_app()
    async with app.router.lifespan_context(app):
        token, _ = install_test_jwt_auth(app)
        headers = {"Authorization": f"Bearer {token}"}
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as ac:
            async def _send():
                return await ac.post(
                    "/api/analysis/combined",
                    headers=headers,
                    files={
                        "file1": ("r.wav", wav1, "audio/wav"),
                        "file2": ("s.wav", wav2, "audio/wav"),
                    },
                )

            r1, r2 = await asyncio.gather(_send(), _send())
            assert r1.status_code == 200
            assert r2.status_code == 200
            assert r1.json()["assessment_code"] == r2.json()["assessment_code"]
            assert r1.json()["speaker_verification"]["cosine_similarity"] == r2.json()["speaker_verification"]["cosine_similarity"]
