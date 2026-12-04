"""Phase 12 comprehensive unit & integration tests (clearly distinguishing mocked vs real inference)."""

from __future__ import annotations

import asyncio
import io
import math
import time
import uuid

import numpy as np
import soundfile as sf
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from app.auth.receipts import verify_analysis_receipt
from app.main import create_app
from app.services.combined_service import evaluate_combined_assessment
from app.utils.audio import AASIST_TARGET_SAMPLES, TARGET_SAMPLE_RATE
from app.utils.audio_quality import assess_audio_quality
from tests.auth_test_helper import install_test_jwt_auth


def _make_speech_wav(
    *,
    duration_sec: float = 6.0,
    amp: float = 0.3,
    clip_factor: float = 1.0,
    pause_tail: bool = False,
) -> bytes:
    n = int(round(duration_sec * TARGET_SAMPLE_RATE))
    t = np.arange(n, dtype=np.float64) / TARGET_SAMPLE_RATE
    env = np.maximum(0.0, np.sin(2.0 * math.pi * 1.5 * t))
    wave = (
        amp
        * clip_factor
        * env
        * (
            0.55 * np.sin(2.0 * math.pi * 145.0 * t)
            + 0.30 * np.sin(2.0 * math.pi * 290.0 * t)
            + 0.15 * np.sin(2.0 * math.pi * 435.0 * t)
        )
    )
    if pause_tail:
        # Leave only 0.25s active at the very start and silence the rest
        active_n = int(0.25 * TARGET_SAMPLE_RATE)
        wave[active_n:] = 0.0
    wave = np.clip(wave, -1.0, 1.0).astype(np.float32)
    buf = io.BytesIO()
    sf.write(buf, wave, TARGET_SAMPLE_RATE, subtype="PCM_16", format="WAV")
    return buf.getvalue()


# ---------------------------------------------------------------------------
# 1. Mocked / Deterministic Rule-Engine & Concurrency Unit Tests
# ---------------------------------------------------------------------------


def test_combined_withholds_trust_when_audio_quality_poor_even_if_cosine_passes():
    """Guardrail: never treat speaker as reliably verified solely from cosine >= threshold when quality is poor."""
    poor_wave = np.zeros(TARGET_SAMPLE_RATE * 5, dtype=np.float32)
    poor_wave[: int(0.2 * TARGET_SAMPLE_RATE)] = 0.2
    poor_q = assess_audio_quality(poor_wave)
    assert poor_q.overall_quality == "poor"

    out = evaluate_combined_assessment(
        reference_result="genuine",
        suspected_result="genuine",
        speaker_result="same_speaker",
        reference_margin=5.0,
        suspected_margin=5.0,
        cosine_similarity=0.65,
        threshold=0.25,
        ref_quality=poor_q,
        susp_quality=poor_q,
    )
    assert out["assessment_code"] == "inconclusive_quality"
    assert out["risk_level"] == "medium"  # preserves PostgreSQL risk CHECK constraint
    assert out["identity_conclusion_trusted"] is False
    assert out["is_inconclusive"] is True


def test_combined_flags_borderline_margin_inconclusive():
    good_q = assess_audio_quality(
        0.3 * np.sin(2.0 * math.pi * 150.0 * (np.arange(TARGET_SAMPLE_RATE * 3) / TARGET_SAMPLE_RATE)).astype(np.float32)
    )
    out = evaluate_combined_assessment(
        reference_result="genuine",
        suspected_result="genuine",
        speaker_result="same_speaker",
        reference_margin=0.20,  # inside +/-0.75 inconclusive band
        suspected_margin=4.0,
        cosine_similarity=0.55,
        threshold=0.25,
        ref_quality=good_q,
        susp_quality=good_q,
    )
    assert out["assessment_code"] == "low_apparent_risk"
    assert out["is_inconclusive"] is True
    assert out["reliability_status"] == "inconclusive"


def test_bounded_inference_timeout_returns_504(monkeypatch):
    """Verify request timeout guard returns HTTP 504 cleanly instead of hanging worker."""
    wav = _make_speech_wav(duration_sec=1.5)
    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)

        def _slow_inference(*args, **kwargs):
            time.sleep(0.35)
            return {}

        monkeypatch.setattr(client.app.state.deepfake_service, "analyze_audio_bytes", _slow_inference)
        monkeypatch.setattr("app.services.inference_guard.settings.INFERENCE_TIMEOUT_SEC", 0.05)

        resp = client.post(
            "/api/detection/analyze",
            headers={"Authorization": f"Bearer {token}"},
            files={"file": ("slow.wav", wav, "audio/wav")},
        )
        assert resp.status_code == 504
        assert "timed out" in resp.json()["detail"].lower()


# ---------------------------------------------------------------------------
# 2. Real Model Multi-Window, Quality Warning, Silence & Receipt Tests
# ---------------------------------------------------------------------------


def test_real_aasist_first_window_vs_full_recording_and_silence_rejection():
    wav_6s = _make_speech_wav(duration_sec=6.0)
    clipped_wav = _make_speech_wav(duration_sec=3.0, amp=0.5, clip_factor=4.0)
    silent_buf = io.BytesIO()
    sf.write(silent_buf, np.zeros(TARGET_SAMPLE_RATE * 2, dtype=np.float32), TARGET_SAMPLE_RATE, subtype="PCM_16", format="WAV")

    with TestClient(create_app()) as client:
        token, uid = install_test_jwt_auth(client.app)
        headers = {"Authorization": f"Bearer {token}"}

        # 1. Pure silence rejected pre-inference (400)
        r_sil = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("silence.wav", silent_buf.getvalue(), "audio/wav")},
        )
        assert r_sil.status_code == 400
        assert "silence" in r_sil.json()["detail"].lower()

        # 2. Default baseline first_window (~4.04s)
        r_first = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("clip_6s.wav", wav_6s, "audio/wav")},
        )
        assert r_first.status_code == 200
        b1 = r_first.json()
        assert b1["analysis_mode"] == "first_window"
        assert b1["window_count"] == 1
        assert math.isclose(b1["analyzed_duration_sec"], AASIST_TARGET_SAMPLES / TARGET_SAMPLE_RATE, abs_tol=0.01)
        assert 0.65 <= b1["coverage_ratio"] <= 0.70
        assert len(b1["window_scores"]) == 1
        assert b1["audio_quality"]["overall_quality"] == "good"
        assert b1["model"]["pipeline_version"] == "phase12-v1"
        assert len(b1["why_this_result"]) >= 3

        # 3. Full recording sequential multi-window scan (>4.04s -> 2 windows, 100% coverage)
        r_full = client.post(
            "/api/detection/analyze?analysis_mode=full_recording",
            headers=headers,
            files={"file": ("clip_6s.wav", wav_6s, "audio/wav")},
        )
        assert r_full.status_code == 200
        b2 = r_full.json()
        assert b2["analysis_mode"] == "full_recording"
        assert b2["window_count"] == 2
        assert b2["coverage_ratio"] == 1.0
        assert math.isclose(b2["analyzed_duration_sec"], 6.0, abs_tol=0.01)
        assert len(b2["window_scores"]) == 2
        assert b2["window_scores"][-1]["end_sec"] == 6.0

        # Verify signed receipt carries Phase 12 version & coverage fields cleanly
        verified = verify_analysis_receipt(b2["receipt_token"], expected_user_id=str(uid))
        assert verified["model_versions"]["pipeline_version"] == "phase12-v1"
        assert verified["detailed_result"]["window_count"] == 2
        assert verified["detailed_result"]["coverage_ratio"] == 1.0

        # 4. Excessive clipping surfaces quality warning before inference
        r_clip = client.post(
            "/api/detection/analyze",
            headers=headers,
            files={"file": ("clipped.wav", clipped_wav, "audio/wav")},
        )
        assert r_clip.status_code == 200
        bc = r_clip.json()
        assert bc["audio_quality"]["has_excessive_clipping"] is True
        warn_codes = {w["code"] for w in bc["audio_quality"]["warnings"]}
        assert "EXCESSIVE_CLIPPING" in warn_codes


def test_real_speaker_and_combined_quality_warnings_propagated():
    clean_wav = _make_speech_wav(duration_sec=3.0)
    insufficient_wav = _make_speech_wav(duration_sec=4.0, pause_tail=True)

    with TestClient(create_app()) as client:
        token, _ = install_test_jwt_auth(client.app)
        headers = {"Authorization": f"Bearer {token}"}

        r_spk = client.post(
            "/api/speaker/verify",
            headers=headers,
            files={
                "file1": ("clean.wav", clean_wav, "audio/wav"),
                "file2": ("low_act.wav", insufficient_wav, "audio/wav"),
            },
        )
        assert r_spk.status_code == 200
        bs = r_spk.json()
        assert bs["is_inconclusive"] is True
        assert bs["reliability_status"] == "inconclusive"
        assert any("INSUFFICIENT_SPEECH" in w["code"] for w in bs["quality_warnings"])

        r_comb = client.post(
            "/api/analysis/combined?analysis_mode=full_recording",
            headers=headers,
            files={
                "file1": ("clean_ref.wav", clean_wav, "audio/wav"),
                "file2": ("low_act_susp.wav", insufficient_wav, "audio/wav"),
            },
        )
        assert r_comb.status_code == 200
        bc = r_comb.json()
        assert bc["audio2_quality"]["has_insufficient_speech"] is True
        assert bc["is_inconclusive"] is True
        assert bc["models"]["pipeline_version"] == "phase12-v1"


def test_timed_out_inference_holds_concurrency_slot_until_worker_exits():
    """Verify timed-out CPU inference cannot bypass INFERENCE_MAX_CONCURRENCY."""
    import asyncio
    import threading
    from httpx import ASGITransport, AsyncClient
    from app.services.inference_guard import run_bounded_cpu_inference

    test_app = FastAPI()
    test_app.state.inference_semaphore = asyncio.Semaphore(1)
    active_workers = 0
    max_concurrent = 0
    lock = threading.Lock()
    release_first_worker = threading.Event()

    def _slow_cpu(tag: str):
        nonlocal active_workers, max_concurrent
        with lock:
            active_workers += 1
            max_concurrent = max(max_concurrent, active_workers)
        try:
            if tag == "first":
                release_first_worker.wait(timeout=2.0)
            return {"tag": tag}
        finally:
            with lock:
                active_workers -= 1

    @test_app.get("/work/{tag}")
    async def _work(request: Request, tag: str, timeout: float = 0.05):
        return await run_bounded_cpu_inference(request, _slow_cpu, tag, timeout_sec=timeout)

    async def _run():
        from app.services import inference_guard
        orig_q = inference_guard.settings.INFERENCE_QUEUE_TIMEOUT_SEC
        inference_guard.settings.INFERENCE_QUEUE_TIMEOUT_SEC = 0.05
        try:
            async with AsyncClient(transport=ASGITransport(app=test_app), base_url="http://test") as ac:
                r1 = await ac.get("/work/first?timeout=0.05")
                assert r1.status_code == 504
                # First CPU worker is still blocked on release_first_worker; second must get 503 busy
                r2 = await ac.get("/work/second?timeout=1.0")
                assert r2.status_code == 503
                assert max_concurrent == 1

                # Once the timed-out worker exits, concurrency slot is cleanly restored
                release_first_worker.set()
                await asyncio.sleep(0.05)
                r3 = await ac.get("/work/third?timeout=1.0")
                assert r3.status_code == 200
                assert max_concurrent == 1
        finally:
            inference_guard.settings.INFERENCE_QUEUE_TIMEOUT_SEC = orig_q

    asyncio.run(_run())
