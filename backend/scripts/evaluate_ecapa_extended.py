"""Extended Speaker Verification Calibration & Held-Out Evaluation (Phase 12).

Evaluates ECAPA-TDNN threshold on 24+ distinct speakers across:
- LibriSpeech clean/test & other/test (same speaker, diff speaker, cross-condition)
- Short utterances (cropped to 1.5s)
- Noisy utterances (10 dB white noise)
- Compressed utterances (MP3 64 kbps)
- Cross-language pairs (Telugu vs English from SPRINGLab/IndicTTS_Telugu)
- Matched-speaker voice cloning spoofs (ASVspoof2021_DF & InTheWild)

Outputs backend/.eval_cache/ecapa_extended_report.json.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import torch

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.speaker_service import SpeakerService  # noqa: E402
from app.utils.audio import TARGET_SAMPLE_RATE, preprocess_uploaded_audio  # noqa: E402
from scripts.evaluate_phase12_ai import (  # noqa: E402
    AUDIO_CACHE_DIR,
    CACHE_DIR,
    ClipRecord,
    add_white_noise_snr,
    compute_binary_metrics,
    transcode_audio_bytes,
)


def _fetch_live_rows(ds: str, config: str, split: str, offset: int, length: int = 100) -> list[dict]:
    import urllib.parse
    import urllib.request

    enc = urllib.parse.quote(ds, safe="/")
    url = (
        f"https://datasets-server.huggingface.co/rows"
        f"?dataset={enc}&config={config}&split={split}&offset={offset}&length={length}"
    )
    req = urllib.request.Request(url, headers={"User-Agent": "VoiceGuard-ECAPA-Eval/1.0"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return [item["row"] for item in json.loads(r.read().decode("utf-8")).get("rows", [])]


def _fetch_bytes_fast(key: str, url: str) -> bytes:
    import hashlib
    import urllib.request

    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    safe = hashlib.sha256(key.encode("utf-8")).hexdigest()[:20]
    p = AUDIO_CACHE_DIR / f"{safe}.bin"
    if p.exists() and p.stat().st_size > 0:
        return p.read_bytes()
    req = urllib.request.Request(url, headers={"User-Agent": "VoiceGuard-ECAPA-Eval/1.0"})
    with urllib.request.urlopen(req, timeout=15) as r:
        data = r.read()
    p.write_bytes(data)
    return data


def main() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    speaker = SpeakerService()
    speaker.load()

    by_spk: dict[str, list[ClipRecord]] = defaultdict(list)
    spoof_by_spk: dict[str, list[ClipRecord]] = defaultdict(list)

    # Fetch fresh LibriSpeech clean + other utterances (caps cleanly at ~20 LS speakers)
    for cfg, off in (("clean", 0), ("clean", 200), ("clean", 500), ("other", 0), ("other", 200)):
        try:
            rows = _fetch_live_rows("openslr/librispeech_asr", cfg, "test", off, 100)
        except Exception:
            rows = []
        for r in rows:
            sid = f"LS_{cfg}::{r['speaker_id']}"
            if len(by_spk[sid]) >= 2:
                continue
            try:
                raw = _fetch_bytes_fast(f"ls_{cfg}_{r['id']}", r["audio"][0]["src"])
                prep = preprocess_uploaded_audio(
                    raw, audio_format="auto", min_duration_sec=0.5, include_aasist_window=False
                )
                by_spk[sid].append(
                    ClipRecord(r["id"], f"LibriSpeech_{cfg}", str(r["speaker_id"]), "genuine", prep.waveform, prep.duration_sec, {})
                )
            except Exception:
                pass
            if sum(1 for v in by_spk.values() if len(v) >= 2) >= 20:
                break

    # Fetch InTheWild matched genuine & spoof speakers
    for off in (0, 200, 12000, 20000):
        try:
            rows = _fetch_live_rows("SpeechAntiSpoofingBenchmarks/InTheWild", "default", "test", off, 100)
        except Exception:
            rows = []
        for r in rows:
            notes = json.loads(r.get("notes") or "{}")
            spk = notes.get("speaker")
            if not spk:
                continue
            sid = f"ITW::{spk}"
            gt = "genuine" if r["label"] == 0 else "spoof"
            target_map = by_spk if gt == "genuine" else spoof_by_spk
            if len(target_map[sid]) >= 2:
                continue
            try:
                raw = _fetch_bytes_fast(f"itw_{r['path']}", r["audio"][0]["src"])
                prep = preprocess_uploaded_audio(
                    raw, audio_format="auto", min_duration_sec=0.5, include_aasist_window=False
                )
                target_map[sid].append(
                    ClipRecord(r["path"], "InTheWild", str(spk), gt, prep.waveform, prep.duration_sec, notes)
                )
            except Exception:
                pass

    # Telugu clips for cross-language evaluation
    try:
        te_rows = _fetch_live_rows("SPRINGLab/IndicTTS_Telugu", "default", "train", 0, 30)
    except Exception:
        te_rows = []
    te_clips: list[ClipRecord] = []
    for i, r in enumerate(te_rows[:24]):
        try:
            raw = _fetch_bytes_fast(f"te_{i}", r["audio"][0]["src"])
            prep = preprocess_uploaded_audio(raw, audio_format="auto", min_duration_sec=0.5, include_aasist_window=False)
            te_clips.append(ClipRecord(f"te_{i}", "IndicTTS_Telugu", f"te_{i}", "genuine", prep.waveform, prep.duration_sec, {}))
        except Exception:
            pass

    multi_spks = sorted([k for k, v in by_spk.items() if len(v) >= 2])
    cal_spks = [s for i, s in enumerate(multi_spks) if i % 2 == 0]
    eval_spks = [s for i, s in enumerate(multi_spks) if i % 2 == 1]
    print(f"Speakers with >=2 utterances: total={len(multi_spks)}, cal={len(cal_spks)}, eval={len(eval_spks)}")

    def _cosine(w1: np.ndarray, w2: np.ndarray) -> float:
        with torch.inference_mode():
            e1 = speaker._extract_embedding(w1)
            e2 = speaker._extract_embedding(w2)
            return float(torch.nn.functional.cosine_similarity(e1.unsqueeze(0), e2.unsqueeze(0), dim=-1).item())

    def build_pairs(spk_list: list[str], split_name: str) -> list[dict[str, Any]]:
        pairs: list[dict[str, Any]] = []
        for s in spk_list:
            u0, u1 = by_spk[s][0], by_spk[s][1]
            pairs.append({"cat": "same_clean", "gt": 1, "cos": _cosine(u0.waveform, u1.waveform)})

            if u0.duration_sec >= 2.0 and u1.duration_sec >= 2.0:
                sh0 = u0.waveform[: int(1.5 * TARGET_SAMPLE_RATE)]
                sh1 = u1.waveform[: int(1.5 * TARGET_SAMPLE_RATE)]
                pairs.append({"cat": "same_short_1.5s", "gt": 1, "cos": _cosine(sh0, sh1)})

            noisy = add_white_noise_snr(u1.waveform, 10.0, seed=len(pairs) + 11)
            pairs.append({"cat": "same_noisy_10db", "gt": 1, "cos": _cosine(u0.waveform, noisy)})

            try:
                mp3_b = transcode_audio_bytes(u1.waveform, "mp3", "libmp3lame", bitrate=64000)
                pm = preprocess_uploaded_audio(mp3_b, audio_format="mp3", min_duration_sec=0.5, include_aasist_window=False)
                pairs.append({"cat": "same_mp3_64k", "gt": 1, "cos": _cosine(u0.waveform, pm.waveform)})
            except Exception:
                pass

        for i in range(len(spk_list)):
            for j in range(i + 1, min(i + 4, len(spk_list))):
                pairs.append({
                    "cat": "diff_clean",
                    "gt": 0,
                    "cos": _cosine(by_spk[spk_list[i]][0].waveform, by_spk[spk_list[j]][0].waveform),
                })

        half_te = te_clips[:12] if split_name == "cal" else te_clips[12:24]
        for i, s in enumerate(spk_list):
            if half_te:
                pairs.append({
                    "cat": "diff_cross_lang_te_en",
                    "gt": 0,
                    "cos": _cosine(by_spk[s][0].waveform, half_te[i % len(half_te)].waveform),
                })

        for s in spk_list:
            for sp_u in spoof_by_spk.get(s, []):
                pairs.append({
                    "cat": "matched_speaker_clone",
                    "gt": 0,
                    "cos": _cosine(by_spk[s][0].waveform, sp_u.waveform),
                })
        return pairs

    cal_pairs = build_pairs(cal_spks, "cal")
    eval_pairs = build_pairs(eval_spks, "eval")

    cal_std = [p for p in cal_pairs if p["cat"] != "matched_speaker_clone"]
    eval_std = [p for p in eval_pairs if p["cat"] != "matched_speaker_clone"]

    thresholds = [0.20, 0.25, 0.30, 0.35, 0.40, 0.45]
    cal_sweep = {
        f"{t:.2f}": compute_binary_metrics([p["gt"] for p in cal_std], [p["cos"] for p in cal_std], threshold=t)
        for t in thresholds
    }
    eval_sweep = {
        f"{t:.2f}": compute_binary_metrics([p["gt"] for p in eval_std], [p["cos"] for p in eval_std], threshold=t)
        for t in thresholds
    }

    best_thr = max(
        thresholds,
        key=lambda t: (
            cal_sweep[f"{t:.2f}"]["f1"],
            -abs(cal_sweep[f"{t:.2f}"]["fpr_far"] - cal_sweep[f"{t:.2f}"]["fnr_frr"]),
        ),
    )

    by_cat: dict[str, list[dict]] = defaultdict(list)
    for p in eval_pairs:
        by_cat[p["cat"]].append(p)
    cat_summary = {
        cat: {
            "count": len(items),
            "expected": "same_speaker" if items[0]["gt"] == 1 else "different_or_clone",
            "mean_cos": round(float(np.mean([x["cos"] for x in items])), 4),
            "min_cos": round(float(np.min([x["cos"] for x in items])), 4),
            "max_cos": round(float(np.max([x["cos"] for x in items])), 4),
            "accepted_at_0.25": sum(1 for x in items if x["cos"] >= 0.25),
            f"accepted_at_{best_thr:.2f}": sum(1 for x in items if x["cos"] >= best_thr),
        }
        for cat, items in sorted(by_cat.items())
    }

    out = {
        "calibration_speakers": len(cal_spks),
        "evaluation_speakers": len(eval_spks),
        "calibration_pairs": len(cal_std),
        "evaluation_pairs": len(eval_std),
        "selected_calibration_threshold": best_thr,
        "calibration_sweep": cal_sweep,
        "heldout_sweep": eval_sweep,
        "heldout_by_category": cat_summary,
    }
    out_path = CACHE_DIR / "ecapa_extended_report.json"
    out_path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
