"""Phase 12 Offline Scientific Validation & Performance Benchmarking Script.

Evaluates:
1. AASIST baseline (first_window) vs multi-window strategies (non-overlapping,
   50%-overlapping, end_aligned vs repeat_pad tails, aggregation methods) using
   strictly separated speaker-disjoint calibration and held-out evaluation splits.
2. Datasets tested (legal, public research corpora streamed via HuggingFace):
   - SpeechAntiSpoofingBenchmarks/ASVspoof2019_LA (in-domain clean)
   - SpeechAntiSpoofingBenchmarks/ASVspoof2021_DF (compressed/vocoded)
   - SpeechAntiSpoofingBenchmarks/InTheWild (real-world deepfake & genuine)
   - openslr/librispeech_asr (clean/test & other/test challenging acoustics)
   - SPRINGLab/IndicTTS_Telugu (Telugu speech)
   - s3prl/mini_voxceleb1 (VoxCeleb1 speakers)
   - Controlled codec (MP3/Opus), SNR noise, short-clip, and spliced-tail stress sets.
3. ECAPA-TDNN threshold sweep (FAR, FRR, EER, confusion matrix) on speaker-disjoint
   calibration vs held-out pairs (same-speaker, different-speaker, short, noisy,
   compressed, cross-language, and matched-speaker cloning spoofs).
4. CPU cold-start latency, warm latency across 5s/10s/30s/60s/120s, and Windows
   Process Working Set / Peak RAM usage.

Outputs JSON summary to backend/.eval_cache/phase12_report.json.
"""

from __future__ import annotations

import ctypes
import ctypes.wintypes
import hashlib
import io
import json
import math
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
import torch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.deepfake_service import DeepfakeService  # noqa: E402
from app.services.speaker_service import SpeakerService  # noqa: E402
from app.utils.audio import (  # noqa: E402
    AASIST_TARGET_SAMPLES,
    TARGET_SAMPLE_RATE,
    pad_or_trim_waveform,
    preprocess_uploaded_audio,
    segment_aasist_windows,
)
from app.utils.audio_quality import assess_audio_quality  # noqa: E402

CACHE_DIR = BACKEND_DIR / ".eval_cache"
AUDIO_CACHE_DIR = CACHE_DIR / "audio"
REPORT_PATH = CACHE_DIR / "phase12_report.json"


# ---------------------------------------------------------------------------
# Windows Process RAM Measurement
# ---------------------------------------------------------------------------


class _PROCESS_MEMORY_COUNTERS(ctypes.Structure):
    _fields_ = [
        ("cb", ctypes.wintypes.DWORD),
        ("PageFaultCount", ctypes.wintypes.DWORD),
        ("PeakWorkingSetSize", ctypes.c_size_t),
        ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t),
        ("PeakPagefileUsage", ctypes.c_size_t),
    ]


def get_win_memory_mb() -> dict[str, float]:
    k32 = ctypes.windll.kernel32
    psapi = ctypes.windll.psapi
    k32.GetCurrentProcess.restype = ctypes.wintypes.HANDLE
    psapi.GetProcessMemoryInfo.argtypes = [
        ctypes.wintypes.HANDLE,
        ctypes.POINTER(_PROCESS_MEMORY_COUNTERS),
        ctypes.wintypes.DWORD,
    ]
    psapi.GetProcessMemoryInfo.restype = ctypes.wintypes.BOOL
    pmc = _PROCESS_MEMORY_COUNTERS()
    pmc.cb = ctypes.sizeof(pmc)
    psapi.GetProcessMemoryInfo(k32.GetCurrentProcess(), ctypes.byref(pmc), pmc.cb)
    return {
        "working_set_mb": round(pmc.WorkingSetSize / 1048576.0, 2),
        "peak_working_set_mb": round(pmc.PeakWorkingSetSize / 1048576.0, 2),
    }


# ---------------------------------------------------------------------------
# HuggingFace Datasets Caching Helpers
# ---------------------------------------------------------------------------


def _fetch_json_cached(cache_name: str, url: str) -> dict:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    path = CACHE_DIR / cache_name
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    req = urllib.request.Request(url, headers={"User-Agent": "VoiceGuard-Phase12-Eval/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read().decode("utf-8")
    path.write_text(raw, encoding="utf-8")
    return json.loads(raw)


def _fetch_audio_cached(key: str, url: str) -> bytes:
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    safe = hashlib.sha256(key.encode("utf-8")).hexdigest()[:20]
    path = AUDIO_CACHE_DIR / f"{safe}.bin"
    if path.exists() and path.stat().st_size > 0:
        return path.read_bytes()
    last_err: Exception | None = None
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "VoiceGuard-Phase12-Eval/1.0"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = resp.read()
            path.write_bytes(data)
            return data
        except Exception as exc:
            last_err = exc
            time.sleep(1.0 + attempt)
    raise RuntimeError(f"Failed to fetch audio {key}: {last_err}")


def fetch_hf_rows(ds: str, config: str, split: str, offset: int, length: int = 100) -> list[dict]:
    enc = urllib.parse.quote(ds, safe="/")
    slug = f"rows_{ds.replace('/', '_')}_{config}_{split}_{offset}_{length}.json"
    url = (
        f"https://datasets-server.huggingface.co/rows"
        f"?dataset={enc}&config={config}&split={split}&offset={offset}&length={length}"
    )
    data = _fetch_json_cached(slug, url)
    return [item["row"] for item in data.get("rows", [])]


def to_wav_bytes(waveform: np.ndarray, sample_rate: int = TARGET_SAMPLE_RATE) -> bytes:
    buf = io.BytesIO()
    sf.write(buf, np.asarray(waveform, dtype=np.float32), sample_rate, subtype="PCM_16", format="WAV")
    return buf.getvalue()


def transcode_audio_bytes(waveform: np.ndarray, container_fmt: str, codec: str, bitrate: int | None = None) -> bytes:
    import av

    buf = io.BytesIO()
    sr = 48000 if codec == "libopus" else 16000
    arr = np.asarray(waveform, dtype=np.float32)
    if sr != TARGET_SAMPLE_RATE:
        from app.utils.audio import resample_audio

        arr = resample_audio(arr, TARGET_SAMPLE_RATE, sr)
    with av.open(buf, mode="w", format=container_fmt) as container:
        stream = container.add_stream(codec, rate=sr)
        if bitrate:
            stream.bit_rate = bitrate
        frame = av.AudioFrame.from_ndarray(arr[None, :], format="fltp", layout="mono")
        frame.sample_rate = sr
        for pkt in stream.encode(frame):
            container.mux(pkt)
        for pkt in stream.encode(None):
            container.mux(pkt)
    return buf.getvalue()


def add_white_noise_snr(waveform: np.ndarray, snr_db: float, seed: int = 42) -> np.ndarray:
    rng = np.random.default_rng(seed)
    sig_power = float(np.mean(np.square(waveform.astype(np.float64)))) + 1e-12
    noise_power = sig_power / (10.0 ** (snr_db / 10.0))
    noise = rng.normal(0.0, math.sqrt(noise_power), size=waveform.shape[0]).astype(np.float32)
    noisy = np.clip(waveform + noise, -1.0, 1.0).astype(np.float32)
    return noisy


# ---------------------------------------------------------------------------
# Metrics Calculation
# ---------------------------------------------------------------------------


def compute_binary_metrics(
    y_true: list[int],
    scores_pos: list[float],
    threshold: float = 0.0,
) -> dict[str, Any]:
    """Compute Accuracy, Precision, Recall, F1, FPR, FNR, EER, Confusion Matrix.

    Positive class = 1 (for AASIST: spoof=1 with score = spoof_logit - bonafide_logit;
    for ECAPA: same_speaker=1 with score = cosine_similarity).
    Prediction is positive when score >= threshold.
    """
    assert len(y_true) == len(scores_pos)
    n = len(y_true)
    if n == 0:
        return {"n": 0}

    tp = fp = tn = fn = 0
    for yt, sc in zip(y_true, scores_pos):
        pred = 1 if sc >= threshold else 0
        if yt == 1 and pred == 1:
            tp += 1
        elif yt == 0 and pred == 1:
            fp += 1
        elif yt == 0 and pred == 0:
            tn += 1
        else:
            fn += 1

    acc = (tp + tn) / n
    prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
    fpr = fp / (fp + tn) if (fp + tn) > 0 else 0.0
    fnr = fn / (fn + tp) if (fn + tp) > 0 else 0.0

    # EER via exact threshold sweep when both positive and negative examples exist
    eer: float | None = None
    eer_thresh: float | None = None
    pos_scores = [s for y, s in zip(y_true, scores_pos) if y == 1]
    neg_scores = [s for y, s in zip(y_true, scores_pos) if y == 0]
    if pos_scores and neg_scores:
        cands = sorted(set(scores_pos))
        best_diff = 1e9
        for t in cands:
            far = sum(1 for s in neg_scores if s >= t) / len(neg_scores)
            frr = sum(1 for s in pos_scores if s < t) / len(pos_scores)
            diff = abs(far - frr)
            if diff < best_diff:
                best_diff = diff
                eer = (far + frr) / 2.0
                eer_thresh = float(t)

    return {
        "n": n,
        "pos": len(pos_scores),
        "neg": len(neg_scores),
        "threshold": round(threshold, 4),
        "accuracy": round(acc, 4),
        "precision": round(prec, 4),
        "recall": round(rec, 4),
        "f1": round(f1, 4),
        "fpr_far": round(fpr, 4),
        "fnr_frr": round(fnr, 4),
        "eer": round(eer, 4) if eer is not None else None,
        "eer_threshold": round(eer_thresh, 4) if eer_thresh is not None else None,
        "confusion_matrix": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
    }


# ---------------------------------------------------------------------------
# Multi-Window Scoring Runner
# ---------------------------------------------------------------------------


def score_aasist_window_strategies(
    deepfake: DeepfakeService,
    waveform: np.ndarray,
) -> dict[str, Any]:
    """Run first_window, non_overlapping, and overlapping-50% on a single waveform.

    Caches identical window tensors per clip when window slices match to avoid redundant
    work in the offline sweep while recording true sequential runtime per strategy.
    """
    model = deepfake._model
    assert model is not None
    model.eval()

    strategies: dict[str, dict[str, Any]] = {}
    configs = [
        ("baseline_first", "first_window", "end_aligned"),
        ("nonoverlap_end_aligned", "non_overlapping", "end_aligned"),
        ("nonoverlap_repeat_pad", "non_overlapping", "repeat_pad"),
        ("overlap50_end_aligned", "overlapping", "end_aligned"),
    ]
    window_cache: dict[tuple[int, int, bool], tuple[float, float]] = {}

    for key, strat, tail_mode in configs:
        windows = segment_aasist_windows(
            waveform,
            strategy=strat,  # type: ignore[arg-type]
            overlap_ratio=0.5,
            tail_mode=tail_mode,  # type: ignore[arg-type]
            max_windows=32,
        )
        win_margins: list[float] = []
        win_weights: list[float] = []
        elapsed_ms = 0.0
        with torch.inference_mode():
            for w in windows:
                sig = (w.start_sample, w.end_sample, w.was_padded)
                if sig in window_cache:
                    margin, dt_ms = window_cache[sig]
                else:
                    wt0 = time.perf_counter()
                    arr_b = np.ascontiguousarray(w.waveform[None, :], dtype=np.float32)
                    tensor = torch.from_numpy(arr_b).to(deepfake.device)
                    _, logits = model(tensor)
                    spoof_l = float(logits[0, 0].item())
                    bona_l = float(logits[0, 1].item())
                    margin = bona_l - spoof_l
                    dt_ms = (time.perf_counter() - wt0) * 1000.0
                    window_cache[sig] = (margin, dt_ms)
                elapsed_ms += dt_ms
                win_margins.append(margin)
                win_weights.append(max(w.valid_fraction, 1e-3))
        margins_arr = np.asarray(win_margins, dtype=np.float64)
        weights_arr = np.asarray(win_weights, dtype=np.float64)

        # Trimmed mean drops extreme low/high window only if >= 4 windows
        if len(margins_arr) >= 4:
            sorted_m = np.sort(margins_arr)
            trimmed = float(np.mean(sorted_m[1:-1]))
        else:
            trimmed = float(np.mean(margins_arr))

        strategies[key] = {
            "window_count": len(windows),
            "elapsed_ms": round(elapsed_ms, 2),
            "mean_margin": float(np.mean(margins_arr)),
            "weighted_mean_margin": float(np.average(margins_arr, weights=weights_arr)),
            "median_margin": float(np.median(margins_arr)),
            "min_margin": float(np.min(margins_arr)),
            "trimmed_mean_margin": trimmed,
            "first_margin": float(margins_arr[0]),
        }

    return strategies


@dataclass
class ClipRecord:
    clip_id: str
    dataset: str
    speaker_id: str
    ground_truth: str  # 'genuine' or 'spoof'
    waveform: np.ndarray
    duration_sec: float
    meta: dict[str, Any]


def build_detection_corpus() -> list[ClipRecord]:
    """Build speaker-tagged detection evaluation corpus across public datasets."""
    records: list[ClipRecord] = []

    def add_clip(cid: str, ds: str, spk: str, gt: str, raw_bytes: bytes, fmt: str = "auto", meta: dict | None = None) -> None:
        try:
            prep = preprocess_uploaded_audio(
                raw_bytes,
                audio_format=fmt,  # type: ignore[arg-type]
                min_duration_sec=0.5,
                max_duration_sec=60.0,
                include_aasist_window=False,
            )
            records.append(
                ClipRecord(
                    clip_id=cid,
                    dataset=ds,
                    speaker_id=str(spk),
                    ground_truth=gt,
                    waveform=prep.waveform,
                    duration_sec=prep.duration_sec,
                    meta=meta or {},
                )
            )
        except Exception:
            pass

    # 1. ASVspoof2019 LA (in-domain) - fetch balanced genuine + spoof rows across offsets
    asv19_rows = (
        fetch_hf_rows("SpeechAntiSpoofingBenchmarks/ASVspoof2019_LA", "default", "test", 0, 100)
        + fetch_hf_rows("SpeechAntiSpoofingBenchmarks/ASVspoof2019_LA", "default", "test", 400, 100)
    )
    cnt19 = {"genuine": 0, "spoof": 0}
    for r in asv19_rows:
        gt = "genuine" if r["label"] == 0 else "spoof"
        if cnt19[gt] >= 30:
            continue
        notes = json.loads(r.get("notes") or "{}")
        spk = notes.get("speaker_id", f"la_{r['path']}")
        src = r["audio"][0]["src"]
        raw = _fetch_audio_cached(f"asv19_{r['path']}", src)
        add_clip(f"asv19_{r['path']}", "ASVspoof2019_LA", spk, gt, raw, meta=notes)
        cnt19[gt] += 1

    # 2. ASVspoof2021 DF (compressed codecs / vocoders)
    asv21_rows = (
        fetch_hf_rows("SpeechAntiSpoofingBenchmarks/ASVspoof2021_DF", "default", "test", 0, 100)
        + fetch_hf_rows("SpeechAntiSpoofingBenchmarks/ASVspoof2021_DF", "default", "test", 25000, 100)
        + fetch_hf_rows("SpeechAntiSpoofingBenchmarks/ASVspoof2021_DF", "default", "test", 60000, 100)
    )
    cnt21 = {"genuine": 0, "spoof": 0}
    for r in asv21_rows:
        gt = "genuine" if r["label"] == 0 else "spoof"
        if cnt21[gt] >= 30:
            continue
        notes = json.loads(r.get("notes") or "{}")
        spk = notes.get("speaker_id", f"df_{r['path']}")
        src = r["audio"][0]["src"]
        raw = _fetch_audio_cached(f"asv21_{r['path']}", src)
        add_clip(f"asv21_{r['path']}", "ASVspoof2021_DF", spk, gt, raw, meta=notes)
        cnt21[gt] += 1

    # 3. InTheWild (real-world celebrity clips, many >4.04s)
    itw_rows = (
        fetch_hf_rows("SpeechAntiSpoofingBenchmarks/InTheWild", "default", "test", 0, 100)
        + fetch_hf_rows("SpeechAntiSpoofingBenchmarks/InTheWild", "default", "test", 4000, 100)
        + fetch_hf_rows("SpeechAntiSpoofingBenchmarks/InTheWild", "default", "test", 12000, 100)
    )
    cnt_itw = {"genuine": 0, "spoof": 0}
    for r in itw_rows:
        gt = "genuine" if r["label"] == 0 else "spoof"
        if cnt_itw[gt] >= 30:
            continue
        notes = json.loads(r.get("notes") or "{}")
        spk = notes.get("speaker", f"itw_{r['path']}")
        src = r["audio"][0]["src"]
        raw = _fetch_audio_cached(f"itw_{r['path']}", src)
        add_clip(f"itw_{r['path']}", "InTheWild", spk, gt, raw, meta=notes)
        cnt_itw[gt] += 1

    # 4. LibriSpeech clean/test + other/test (genuine English clean & noisy/challenging)
    ls_clean = fetch_hf_rows("openslr/librispeech_asr", "clean", "test", 0, 80)
    ls_other = fetch_hf_rows("openslr/librispeech_asr", "other", "test", 0, 80)
    seen_ls = 0
    for r in ls_clean[:20]:
        raw = _fetch_audio_cached(f"lsc_{r['id']}", r["audio"][0]["src"])
        add_clip(f"lsc_{r['id']}", "LibriSpeech_clean", f"ls_{r['speaker_id']}", "genuine", raw)
        seen_ls += 1
    for r in ls_other[:20]:
        raw = _fetch_audio_cached(f"lso_{r['id']}", r["audio"][0]["src"])
        add_clip(f"lso_{r['id']}", "LibriSpeech_other", f"ls_{r['speaker_id']}", "genuine", raw)

    # 5. IndicTTS_Telugu (genuine Telugu speech)
    te_rows = fetch_hf_rows("SPRINGLab/IndicTTS_Telugu", "default", "train", 0, 60)
    for i, r in enumerate(te_rows[:24]):
        raw = _fetch_audio_cached(f"te_{i}", r["audio"][0]["src"])
        add_clip(f"te_{i}", "IndicTTS_Telugu", f"te_g{r.get('gender', '0')}_{i % 4}", "genuine", raw)

    return records


def split_calibration_evaluation(records: list[ClipRecord]) -> tuple[list[ClipRecord], list[ClipRecord]]:
    """Deterministic speaker-disjoint 50/50 split within each dataset."""
    by_ds: dict[str, list[ClipRecord]] = defaultdict(list)
    for rec in records:
        by_ds[rec.dataset].append(rec)

    cal: list[ClipRecord] = []
    ev: list[ClipRecord] = []
    for ds, items in sorted(by_ds.items()):
        speakers = sorted({r.speaker_id for r in items})
        cal_spks = {s for idx, s in enumerate(speakers) if idx % 2 == 0}
        if len(speakers) == 1:
            # Fallback chronological split if corpus only exposes 1 speaker ID
            mid = len(items) // 2
            cal.extend(items[:mid])
            ev.extend(items[mid:])
            continue
        for r in items:
            if r.speaker_id in cal_spks:
                cal.append(r)
            else:
                ev.append(r)
    return cal, ev


def evaluate_speaker_verification(speaker: SpeakerService, corpus: list[ClipRecord]) -> dict[str, Any]:
    """Evaluate ECAPA-TDNN threshold on speaker-disjoint calibration vs held-out pairs."""
    # Group genuine utterances by dataset + speaker_id
    by_spk: dict[str, list[ClipRecord]] = defaultdict(list)
    spoof_by_spk: dict[str, list[ClipRecord]] = defaultdict(list)
    for rec in corpus:
        if rec.dataset in ("LibriSpeech_clean", "LibriSpeech_other", "InTheWild", "ASVspoof2019_LA", "ASVspoof2021_DF"):
            key = f"{rec.dataset}::{rec.speaker_id}"
            if rec.ground_truth == "genuine":
                by_spk[key].append(rec)
            else:
                spoof_by_spk[key].append(rec)

    # Also include s3prl/mini_voxceleb1 test split (300 rows grouped by speaker label)
    vox_rows = (
        fetch_hf_rows("s3prl/mini_voxceleb1", "default", "test", 0, 100)
        + fetch_hf_rows("s3prl/mini_voxceleb1", "default", "test", 100, 100)
        + fetch_hf_rows("s3prl/mini_voxceleb1", "default", "test", 200, 100)
    )
    vox_by_spk: dict[str, list[ClipRecord]] = defaultdict(list)
    for idx, r in enumerate(vox_rows[:120]):
        raw = _fetch_audio_cached(f"vox_{idx}", r["audio"][0]["src"])
        try:
            prep = preprocess_uploaded_audio(raw, audio_format="auto", min_duration_sec=0.5, include_aasist_window=False)
            spk = f"MiniVoxCeleb1::{r['label']}"
            vox_by_spk[spk].append(
                ClipRecord(f"vox_{idx}", "MiniVoxCeleb1", str(r["label"]), "genuine", prep.waveform, prep.duration_sec, {})
            )
        except Exception:
            pass

    all_spk_groups = {**by_spk, **vox_by_spk}
    multi_utt_spks = sorted([k for k, v in all_spk_groups.items() if len(v) >= 2])

    # Split speakers cleanly 50/50 into Calibration Speakers vs Held-Out Evaluation Speakers
    cal_spks = [s for i, s in enumerate(multi_utt_spks) if i % 2 == 0]
    eval_spks = [s for i, s in enumerate(multi_utt_spks) if i % 2 == 1]

    te_clips = [r for r in corpus if r.dataset == "IndicTTS_Telugu"]

    def _cosine(w1: np.ndarray, w2: np.ndarray) -> float:
        with torch.inference_mode():
            e1 = speaker._extract_embedding(w1)
            e2 = speaker._extract_embedding(w2)
            return float(torch.nn.functional.cosine_similarity(e1.unsqueeze(0), e2.unsqueeze(0), dim=-1).item())

    def build_pairs_for_speakers(spk_list: list[str], split_name: str) -> list[dict[str, Any]]:
        pairs: list[dict[str, Any]] = []
        # 1. Clean same-speaker genuine pairs
        for s in spk_list:
            utts = all_spk_groups[s]
            cos = _cosine(utts[0].waveform, utts[1].waveform)
            pairs.append({"cat": "same_clean", "gt": 1, "cos": cos, "spk1": s, "spk2": s})

            # 2. Short clip pair (crop utt1 & utt2 to 1.5s if >=2.0s)
            if utts[0].duration_sec >= 2.0 and utts[1].duration_sec >= 2.0:
                short1 = utts[0].waveform[: int(1.5 * TARGET_SAMPLE_RATE)]
                short2 = utts[1].waveform[: int(1.5 * TARGET_SAMPLE_RATE)]
                pairs.append({"cat": "same_short_1.5s", "gt": 1, "cos": _cosine(short1, short2)})

            # 3. Noisy condition (10 dB white noise on utt2)
            noisy2 = add_white_noise_snr(utts[1].waveform, 10.0, seed=len(pairs))
            pairs.append({"cat": "same_noisy_10db", "gt": 1, "cos": _cosine(utts[0].waveform, noisy2)})

            # 4. Compressed MP3 condition on utt2
            try:
                mp3_b = transcode_audio_bytes(utts[1].waveform, "mp3", "libmp3lame", bitrate=64000)
                prep_mp3 = preprocess_uploaded_audio(mp3_b, audio_format="mp3", min_duration_sec=0.5, include_aasist_window=False)
                pairs.append({"cat": "same_mp3_64k", "gt": 1, "cos": _cosine(utts[0].waveform, prep_mp3.waveform)})
            except Exception:
                pass

        # 5. Different-speaker genuine pairs
        for i in range(len(spk_list)):
            for j in range(i + 1, min(i + 4, len(spk_list))):
                s1, s2 = spk_list[i], spk_list[j]
                pairs.append({"cat": "diff_clean", "gt": 0, "cos": _cosine(all_spk_groups[s1][0].waveform, all_spk_groups[s2][0].waveform)})

        # 6. Cross-language impostor pairs (English vs Telugu genuine speakers)
        offset_te = 0 if split_name == "cal" else len(te_clips) // 2
        half_te = te_clips[offset_te : offset_te + max(1, len(te_clips) // 2)]
        for i, s in enumerate(spk_list[: min(10, len(spk_list))]):
            if half_te:
                te_u = half_te[i % len(half_te)]
                pairs.append({"cat": "diff_cross_lang_te_en", "gt": 0, "cos": _cosine(all_spk_groups[s][0].waveform, te_u.waveform)})

        # 7. Matched-speaker cloning spoofs (genuine vs spoof of SAME speaker_id)
        for s in spk_list:
            if s in spoof_by_spk and spoof_by_spk[s]:
                gen_u = all_spk_groups[s][0]
                sp_u = spoof_by_spk[s][0]
                pairs.append({"cat": "matched_speaker_clone", "gt": 0, "cos": _cosine(gen_u.waveform, sp_u.waveform)})

        return pairs

    cal_pairs = build_pairs_for_speakers(cal_spks, "cal")
    eval_pairs = build_pairs_for_speakers(eval_spks, "eval")

    # Separate genuine pairs vs standard different-speaker pairs for threshold selection
    cal_std = [p for p in cal_pairs if p["cat"] != "matched_speaker_clone"]
    eval_std = [p for p in eval_pairs if p["cat"] != "matched_speaker_clone"]

    sweep_cal = {}
    for thr in [0.20, 0.25, 0.30, 0.35, 0.40, 0.45]:
        sweep_cal[f"{thr:.2f}"] = compute_binary_metrics(
            [p["gt"] for p in cal_std], [p["cos"] for p in cal_std], threshold=thr
        )

    # Best F1/EER-balanced threshold on calibration set
    best_thr = max(
        [0.20, 0.25, 0.30, 0.35, 0.40, 0.45],
        key=lambda t: (sweep_cal[f"{t:.2f}"]["f1"], -abs(sweep_cal[f"{t:.2f}"]["fpr_far"] - sweep_cal[f"{t:.2f}"]["fnr_frr"])),
    )

    eval_summary = {
        "threshold_0.25_baseline": compute_binary_metrics(
            [p["gt"] for p in eval_std], [p["cos"] for p in eval_std], threshold=0.25
        ),
        f"threshold_{best_thr:.2f}_calibrated": compute_binary_metrics(
            [p["gt"] for p in eval_std], [p["cos"] for p in eval_std], threshold=best_thr
        ),
    }

    # Per-category summary on held-out eval pairs
    by_cat: dict[str, list[dict]] = defaultdict(list)
    for p in eval_pairs:
        by_cat[p["cat"]].append(p)
    cat_stats = {}
    for cat, items in sorted(by_cat.items()):
        c_vals = [x["cos"] for x in items]
        pass_25 = sum(1 for c in c_vals if c >= 0.25)
        pass_cal = sum(1 for c in c_vals if c >= best_thr)
        cat_stats[cat] = {
            "count": len(items),
            "expected": "same_speaker" if items[0]["gt"] == 1 else "different_or_clone",
            "mean_cos": round(float(np.mean(c_vals)), 4),
            "min_cos": round(float(np.min(c_vals)), 4),
            "max_cos": round(float(np.max(c_vals)), 4),
            "accepted_at_0.25": pass_25,
            f"accepted_at_{best_thr:.2f}": pass_cal,
        }

    return {
        "calibration_speakers_count": len(cal_spks),
        "evaluation_speakers_count": len(eval_spks),
        "calibration_pairs_count": len(cal_std),
        "evaluation_pairs_count": len(eval_std),
        "calibration_sweep": sweep_cal,
        "selected_calibration_threshold": best_thr,
        "heldout_evaluation": eval_summary,
        "heldout_by_category": cat_stats,
    }


def benchmark_latency_and_ram(deepfake: DeepfakeService, speaker: SpeakerService) -> dict[str, Any]:
    """Measure warm inference runtime across 5s, 10s, 30s, 60s, and 120s recordings."""
    results: dict[str, Any] = {}
    t_gen = np.arange(120 * TARGET_SAMPLE_RATE, dtype=np.float64) / TARGET_SAMPLE_RATE
    base_wave = (
        0.3 * np.sin(2.0 * math.pi * 145.0 * t_gen)
        + 0.15 * np.sin(2.0 * math.pi * 290.0 * t_gen)
    ).astype(np.float32)

    for sec in (5, 10, 30, 60, 120):
        clip = np.ascontiguousarray(base_wave[: sec * TARGET_SAMPLE_RATE], dtype=np.float32)
        wav_b = to_wav_bytes(clip)

        # Baseline first window
        t0 = time.perf_counter()
        prep = preprocess_uploaded_audio(wav_b, min_duration_sec=0.1, max_duration_sec=120.0)
        q0 = assess_audio_quality(prep.waveform)
        _ = deepfake.analyze_preprocessed(prep, filename=f"bench_{sec}s.wav")
        t_first = (time.perf_counter() - t0) * 1000.0

        # Non-overlapping end-aligned full recording
        t1 = time.perf_counter()
        wins_no = segment_aasist_windows(prep.waveform, strategy="non_overlapping", tail_mode="end_aligned")
        with torch.inference_mode():
            for w in wins_no:
                deepfake._model.eval()
                deepfake._model(torch.from_numpy(w.waveform[None, :]).to(deepfake.device))
        t_nonov = (time.perf_counter() - t1) * 1000.0

        # Overlapping 50%
        t2 = time.perf_counter()
        wins_ov = segment_aasist_windows(prep.waveform, strategy="overlapping", overlap_ratio=0.5, tail_mode="end_aligned")
        with torch.inference_mode():
            for w in wins_ov:
                deepfake._model.eval()
                deepfake._model(torch.from_numpy(w.waveform[None, :]).to(deepfake.device))
        t_ov50 = (time.perf_counter() - t2) * 1000.0

        # ECAPA single embedding extraction time
        t3 = time.perf_counter()
        with torch.inference_mode():
            speaker._extract_embedding(prep.waveform)
        t_ecapa = (time.perf_counter() - t3) * 1000.0

        results[f"{sec}s"] = {
            "quality_check_status": q0.overall_quality,
            "first_window_ms": round(t_first, 2),
            "nonoverlap_windows": len(wins_no),
            "nonoverlap_aasist_ms": round(t_nonov, 2),
            "overlap50_windows": len(wins_ov),
            "overlap50_aasist_ms": round(t_ov50, 2),
            "ecapa_single_embed_ms": round(t_ecapa, 2),
            "ram_mb": get_win_memory_mb(),
        }
    return results


def main() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    mem_start = get_win_memory_mb()

    deepfake = DeepfakeService()
    speaker = SpeakerService()

    t_cold0 = time.perf_counter()
    deepfake.load()
    t_aasist_load = round((time.perf_counter() - t_cold0) * 1000.0, 2)

    t_cold1 = time.perf_counter()
    speaker.load()
    t_ecapa_load = round((time.perf_counter() - t_cold1) * 1000.0, 2)
    mem_loaded = get_win_memory_mb()

    # Cold-start first inference timing vs warm second inference
    t_gen = np.arange(3 * TARGET_SAMPLE_RATE, dtype=np.float64) / TARGET_SAMPLE_RATE
    warm_wav = to_wav_bytes((0.3 * np.sin(2.0 * math.pi * 150.0 * t_gen)).astype(np.float32))
    t_inf0 = time.perf_counter()
    _ = deepfake.analyze_audio_bytes(warm_wav)
    t_cold_aasist_inf = round((time.perf_counter() - t_inf0) * 1000.0, 2)
    t_inf1 = time.perf_counter()
    _ = deepfake.analyze_audio_bytes(warm_wav)
    t_warm_aasist_inf = round((time.perf_counter() - t_inf1) * 1000.0, 2)

    print("Building detection evaluation corpus from HF public datasets...")
    corpus = build_detection_corpus()
    print(f"Collected {len(corpus)} real clips.")

    cal_clips, eval_clips = split_calibration_evaluation(corpus)
    print(f"Split: cal={len(cal_clips)} clips, eval={len(eval_clips)} clips")

    # Score all clips across window strategies
    print("Scoring calibration and held-out evaluation clips across AASIST window strategies...")
    all_scored: dict[str, dict] = {}
    for rec in corpus:
        all_scored[rec.clip_id] = score_aasist_window_strategies(deepfake, rec.waveform)

    def summarize_subset(sub: list[ClipRecord]) -> dict[str, Any]:
        y_true = [1 if r.ground_truth == "spoof" else 0 for r in sub]
        out = {}
        for strat_key, agg_keys in [
            ("baseline_first", ["first_margin"]),
            ("nonoverlap_end_aligned", ["mean_margin", "weighted_mean_margin", "median_margin", "min_margin", "trimmed_mean_margin"]),
            ("nonoverlap_repeat_pad", ["mean_margin", "weighted_mean_margin", "min_margin"]),
            ("overlap50_end_aligned", ["mean_margin", "weighted_mean_margin", "min_margin"]),
        ]:
            for ak in agg_keys:
                # Positive class spoof => spoof_logit - bona_logit = -margin >= 0.0
                scores = [-all_scored[r.clip_id][strat_key][ak] for r in sub]
                m = compute_binary_metrics(y_true, scores, threshold=0.0)
                m["avg_ms"] = round(float(np.mean([all_scored[r.clip_id][strat_key]["elapsed_ms"] for r in sub])), 2) if sub else 0.0
                out[f"{strat_key}.{ak}"] = m
        return out

    # Controlled Spliced Partial-Spoof Evaluation (held-out long genuine [0:4.5s] + held-out spoof [0:4.0s])
    long_gen_eval = [r for r in eval_clips if r.ground_truth == "genuine" and r.duration_sec > 4.5]
    spoof_eval = [r for r in eval_clips if r.ground_truth == "spoof" and r.duration_sec >= 2.0]
    spliced_results = []
    for idx in range(min(10, len(long_gen_eval), len(spoof_eval))):
        g = long_gen_eval[idx]
        s = spoof_eval[idx]
        prefix = g.waveform[: int(4.5 * TARGET_SAMPLE_RATE)]
        suffix = s.waveform[: int(4.04 * TARGET_SAMPLE_RATE)]
        spliced_wav = np.concatenate([prefix, suffix]).astype(np.float32)
        sc = score_aasist_window_strategies(deepfake, spliced_wav)
        spliced_results.append(
            {
                "id": f"spliced_{idx}",
                "first_pred": "spoof" if sc["baseline_first"]["first_margin"] < 0 else "genuine",
                "nonov_mean_pred": "spoof" if sc["nonoverlap_end_aligned"]["mean_margin"] < 0 else "genuine",
                "nonov_min_pred": "spoof" if sc["nonoverlap_end_aligned"]["min_margin"] < 0 else "genuine",
                "ov50_min_pred": "spoof" if sc["overlap50_end_aligned"]["min_margin"] < 0 else "genuine",
            }
        )

    # Controlled Compression & Noise Stress Test on held-out ASVspoof2019/InTheWild balanced subset
    stress_base = [r for r in eval_clips if r.dataset in ("ASVspoof2019_LA", "InTheWild")][:20]
    stress_summary = {}
    if stress_base:
        y_st = [1 if r.ground_truth == "spoof" else 0 for r in stress_base]
        stress_summary["clean_baseline"] = compute_binary_metrics(
            y_st, [-all_scored[r.clip_id]["baseline_first"]["first_margin"] for r in stress_base]
        )
        for cname, cfmt, ccodec in [("mp3_64k", "mp3", "libmp3lame"), ("opus_webm", "webm", "libopus")]:
            sc_list = []
            for r in stress_base:
                cb = transcode_audio_bytes(r.waveform, cfmt, ccodec, bitrate=64000)
                p = preprocess_uploaded_audio(cb, audio_format=cfmt, min_duration_sec=0.5, include_aasist_window=False)  # type: ignore[arg-type]
                res = score_aasist_window_strategies(deepfake, p.waveform)
                sc_list.append(-res["nonoverlap_end_aligned"]["mean_margin"])
            stress_summary[cname] = compute_binary_metrics(y_st, sc_list)
        noisy_sc = []
        for idx, r in enumerate(stress_base):
            nw = add_white_noise_snr(r.waveform, 12.0, seed=idx + 100)
            res = score_aasist_window_strategies(deepfake, nw)
            noisy_sc.append(-res["nonoverlap_end_aligned"]["mean_margin"])
        stress_summary["noisy_12db"] = compute_binary_metrics(y_st, noisy_sc)

    # ECAPA Speaker Verification Evaluation
    print("Evaluating ECAPA-TDNN threshold on speaker-disjoint calibration vs held-out pairs...")
    ecapa_report = evaluate_speaker_verification(speaker, corpus)

    # Latency & RAM Benchmarks (5s - 120s)
    print("Running CPU latency and RAM benchmarks (5s, 10s, 30s, 60s, 120s)...")
    perf_bench = benchmark_latency_and_ram(deepfake, speaker)

    # Breakdown by dataset on Held-Out Evaluation split
    by_ds_eval: dict[str, list[ClipRecord]] = defaultdict(list)
    for r in eval_clips:
        by_ds_eval[r.dataset].append(r)

    per_ds_compare = {}
    for ds_name, items in sorted(by_ds_eval.items()):
        per_ds_compare[ds_name] = {
            "count": len(items),
            "gt_genuine": sum(1 for x in items if x.ground_truth == "genuine"),
            "gt_spoof": sum(1 for x in items if x.ground_truth == "spoof"),
            "long_gt_4_04s": sum(1 for x in items if x.duration_sec > 4.04),
            "strategies": summarize_subset(items),
        }

    # Long recordings (> 4.04s) subset comparison across Cal and Eval
    cal_long = [r for r in cal_clips if r.duration_sec > 4.04]
    eval_long = [r for r in eval_clips if r.duration_sec > 4.04]

    final_report = {
        "system": {
            "aasist_load_ms": t_aasist_load,
            "ecapa_load_ms": t_ecapa_load,
            "cold_first_aasist_ms": t_cold_aasist_inf,
            "warm_aasist_ms": t_warm_aasist_inf,
            "ram_start_mb": mem_start,
            "ram_after_models_loaded_mb": mem_loaded,
            "ram_end_mb": get_win_memory_mb(),
        },
        "corpus_counts": {
            ds: {
                "total": len([r for r in corpus if r.dataset == ds]),
                "cal": len([r for r in cal_clips if r.dataset == ds]),
                "eval": len([r for r in eval_clips if r.dataset == ds]),
                "long_gt_4.04s": len([r for r in corpus if r.dataset == ds and r.duration_sec > 4.04]),
            }
            for ds in sorted({r.dataset for r in corpus})
        },
        "aasist_calibration_all": summarize_subset(cal_clips),
        "aasist_calibration_long_gt_4_04s": summarize_subset(cal_long),
        "aasist_evaluation_all": summarize_subset(eval_clips),
        "aasist_evaluation_long_gt_4_04s": summarize_subset(eval_long),
        "aasist_evaluation_by_dataset": per_ds_compare,
        "controlled_spliced_tail_10clips": {
            "total": len(spliced_results),
            "first_window_caught": sum(1 for x in spliced_results if x["first_pred"] == "spoof"),
            "nonov_mean_caught": sum(1 for x in spliced_results if x["nonov_mean_pred"] == "spoof"),
            "nonov_min_caught": sum(1 for x in spliced_results if x["nonov_min_pred"] == "spoof"),
            "ov50_min_caught": sum(1 for x in spliced_results if x["ov50_min_pred"] == "spoof"),
        },
        "controlled_codec_noise_stress": stress_summary,
        "ecapa_evaluation": ecapa_report,
        "latency_and_ram_by_duration": perf_bench,
    }

    REPORT_PATH.write_text(json.dumps(final_report, indent=2), encoding="utf-8")
    print(f"\nSaved full evaluation report to {REPORT_PATH}")
    print(json.dumps({
        "system": final_report["system"],
        "corpus_counts": final_report["corpus_counts"],
        "controlled_spliced_tail_10clips": final_report["controlled_spliced_tail_10clips"],
        "ecapa_summary": {
            "selected_cal_thr": ecapa_report["selected_calibration_threshold"],
            "heldout": ecapa_report["heldout_evaluation"],
            "by_cat": ecapa_report["heldout_by_category"],
        },
    }, indent=2))


if __name__ == "__main__":
    main()
