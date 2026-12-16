"""Phase 15 Baseline & Post-Training AASIST Evaluation and Comparison Script.

Measures on both `first_window` (~4.04s) and `full_recording` multi-window modes:
- Accuracy, Precision, Recall, F1-score
- Equal Error Rate (EER) and EER threshold
- False-Positive Rate (FPR: genuine speech incorrectly flagged as spoof)
- False-Negative Rate (FNR: spoof/AI speech missed as genuine)
- Inference speed (`avg_ms`, `p95_ms`, `clips_per_sec`) on CPU or GPU
- Optional stratified breakdowns by language, dataset, generative model, and duration (>4.04s)
- Optional stress testing (12 dB ambient noise, Opus 24k, MP3 64k, mic channel EQ)
- Side-by-side comparison against baseline JSON report (`--compare`)
"""

from __future__ import annotations

import argparse
import json
import math
import statistics
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf
import torch

SCRIPT_DIR = Path(__file__).resolve().parent
ML_ROOT = SCRIPT_DIR.parent
REPO_ROOT = ML_ROOT.parent
BACKEND_ROOT = REPO_ROOT / "backend"

for p in (str(SCRIPT_DIR), str(BACKEND_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.models.aasist.architecture import Model as AASISTModel  # noqa: E402
from app.models.aasist.loader import AASIST_D_ARGS  # noqa: E402
from audio_preprocess import (  # noqa: E402
    AASIST_TARGET_SAMPLES,
    TARGET_SAMPLE_RATE,
    apply_codec_compression,
    apply_mic_channel_variation,
    apply_snr_noise,
    decode_audio_bytes_to_16k_mono,
    pad_or_crop_window,
    segment_nonoverlap_end_aligned,
)


def load_aasist_checkpoint(checkpoint_path: Path, device: str = "cpu") -> AASISTModel:
    """Load either official AASIST.pth or a Phase 15 fine-tuned checkpoint."""
    model = AASISTModel(AASIST_D_ARGS)
    ckpt = torch.load(checkpoint_path, map_location="cpu", weights_only=False)
    if isinstance(ckpt, dict):
        if "model_state_dict" in ckpt:
            ckpt = ckpt["model_state_dict"]
        elif "state_dict" in ckpt:
            ckpt = ckpt["state_dict"]
    if not isinstance(ckpt, dict):
        raise ValueError(f"Checkpoint '{checkpoint_path}' does not contain a valid state_dict.")
    model.load_state_dict(ckpt, strict=True)
    model.to(torch.device(device))
    model.eval()
    return model


def compute_metrics(
    y_spoof: list[int],
    spoof_scores: list[float],
    latencies_ms: list[float],
    threshold: float = 0.0,
) -> dict[str, Any]:
    """Compute detection metrics with spoof=1 (score = spoof_logit - bonafide_logit)."""
    n = len(y_spoof)
    if n == 0:
        return {"n": 0}

    tp = fp = tn = fn = 0
    for yt, sc in zip(y_spoof, spoof_scores):
        pred_spoof = 1 if sc > threshold else 0
        if yt == 1 and pred_spoof == 1:
            tp += 1
        elif yt == 0 and pred_spoof == 1:
            fp += 1
        elif yt == 0 and pred_spoof == 0:
            tn += 1
        else:
            fn += 1

    acc = (tp + tn) / n
    prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
    fpr = fp / (fp + tn) if (fp + tn) > 0 else 0.0
    fnr = fn / (fn + tp) if (fn + tp) > 0 else 0.0

    pos_scores = sorted(s for y, s in zip(y_spoof, spoof_scores) if y == 1)
    neg_scores = sorted(s for y, s in zip(y_spoof, spoof_scores) if y == 0)
    eer: float | None = None
    eer_threshold: float | None = None
    if pos_scores and neg_scores:
        best_diff = 1e9
        for cand in sorted(set(spoof_scores)):
            far = sum(1 for s in neg_scores if s > cand) / len(neg_scores)
            frr = sum(1 for s in pos_scores if s <= cand) / len(pos_scores)
            diff = abs(far - frr)
            if diff < best_diff:
                best_diff = diff
                eer = (far + frr) / 2.0
                eer_threshold = float(cand)

    sorted_lat = sorted(latencies_ms)
    p95_idx = min(len(sorted_lat) - 1, int(0.95 * (len(sorted_lat) - 1)))
    avg_ms = statistics.mean(sorted_lat)
    return {
        "n": n,
        "spoof_count": len(pos_scores),
        "genuine_count": len(neg_scores),
        "accuracy": round(acc, 4),
        "precision": round(prec, 4),
        "recall": round(rec, 4),
        "f1_score": round(f1, 4),
        "eer": round(eer, 4) if eer is not None else None,
        "eer_threshold": round(eer_threshold, 4) if eer_threshold is not None else None,
        "fpr_genuine_flagged_as_spoof": round(fpr, 4),
        "fnr_spoof_missed_as_genuine": round(fnr, 4),
        "confusion_matrix": {
            "tp_spoof_caught": tp,
            "fp_genuine_flagged": fp,
            "tn_genuine_ok": tn,
            "fn_spoof_missed": fn,
        },
        "inference_speed": {
            "avg_ms": round(avg_ms, 2),
            "p95_ms": round(sorted_lat[p95_idx], 2),
            "clips_per_sec": round(1000.0 / avg_ms, 2) if avg_ms > 0 else 0.0,
        },
    }


def score_waveform(
    model: AASISTModel,
    waveform: np.ndarray,
    *,
    device: str,
    mode: str,
) -> tuple[float, float]:
    """Return `(spoof_score = spoof_logit - bonafide_logit, elapsed_ms)`."""
    t0 = time.perf_counter()
    with torch.inference_mode():
        if mode == "full_recording" and waveform.shape[0] > AASIST_TARGET_SAMPLES:
            windows = segment_nonoverlap_end_aligned(waveform)
            batch = np.stack([w for w, _ in windows], axis=0).astype(np.float32)
            weights = np.asarray([wt for _, wt in windows], dtype=np.float64)
            tensor = torch.from_numpy(batch).to(device)
            _, logits = model(tensor)
            logits_np = logits.detach().cpu().numpy().astype(np.float64)
            spoof_logit = float(np.average(logits_np[:, 0], weights=weights))
            bonafide_logit = float(np.average(logits_np[:, 1], weights=weights))
        else:
            win = pad_or_crop_window(waveform, crop_mode="first")
            tensor = torch.from_numpy(win[None, :]).to(device)
            _, logits = model(tensor)
            spoof_logit = float(logits[0, 0].item())
            bonafide_logit = float(logits[0, 1].item())
    if device.startswith("cuda"):
        torch.cuda.synchronize()
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return spoof_logit - bonafide_logit, elapsed_ms


def load_manifest_records(manifest_path: Path, split: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for line in manifest_path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        if split != "all" and item.get("split") != split:
            continue
        rows.append(item)
    return rows


def read_record_waveform(item: dict[str, Any], manifest_dir: Path) -> np.ndarray:
    raw_path = Path(item["audio_path"])
    if not raw_path.is_absolute():
        raw_path = (manifest_dir / raw_path).resolve()
    data, sr = sf.read(str(raw_path), dtype="float32", always_2d=False)
    if sr == TARGET_SAMPLE_RATE and data.ndim == 1:
        return np.clip(data, -1.0, 1.0).astype(np.float32, copy=False)
    return decode_audio_bytes_to_16k_mono(raw_path.read_bytes(), filename=raw_path.name)[0]


def evaluate_manifest(
    model: AASISTModel,
    records: list[dict[str, Any]],
    *,
    manifest_dir: Path,
    device: str,
    mode: str,
    threshold: float = 0.0,
    stress_test: bool = False,
) -> dict[str, Any]:
    y_all: list[int] = []
    s_all: list[float] = []
    t_all: list[float] = []

    by_lang: dict[str, tuple[list[int], list[float], list[float]]] = defaultdict(lambda: ([], [], []))
    by_ds: dict[str, tuple[list[int], list[float], list[float]]] = defaultdict(lambda: ([], [], []))
    by_gen: dict[str, tuple[list[int], list[float], list[float]]] = defaultdict(lambda: ([], [], []))
    long_tuple: tuple[list[int], list[float], list[float]] = ([], [], [])

    stress_buckets: dict[str, tuple[list[int], list[float], list[float]]] = (
        {
            "noise_12dB": ([], [], []),
            "mic_eq": ([], [], []),
            "opus_24k": ([], [], []),
            "mp3_64k": ([], [], []),
        }
        if stress_test
        else {}
    )
    rng = np.random.default_rng(15015)

    for idx, rec in enumerate(records):
        # Dataset label convention: label == 1 means genuine, label == 0 means spoof
        # AASIST spoof-positive convention: is_spoof = 1 when synthetic, 0 when genuine.
        is_spoof = 1 if int(rec["label"]) == 0 else 0
        wf = read_record_waveform(rec, manifest_dir)
        sc, dt_ms = score_waveform(model, wf, device=device, mode=mode)

        y_all.append(is_spoof)
        s_all.append(sc)
        t_all.append(dt_ms)

        for bucket_map, key in (
            (by_lang, str(rec.get("language") or "unknown")),
            (by_ds, str(rec.get("source_dataset") or "unknown")),
            (by_gen, str(rec.get("generative_model") or "genuine")),
        ):
            ys, ss, ts = bucket_map[key]
            ys.append(is_spoof)
            ss.append(sc)
            ts.append(dt_ms)

        if wf.shape[0] > AASIST_TARGET_SAMPLES:
            long_tuple[0].append(is_spoof)
            long_tuple[1].append(sc)
            long_tuple[2].append(dt_ms)

        if stress_test and idx < 200:
            variants = {
                "noise_12dB": apply_snr_noise(wf, 12.0, rng),
                "mic_eq": apply_mic_channel_variation(wf, rng),
                "opus_24k": apply_codec_compression(wf, codec="opus", bitrate=24000),
                "mp3_64k": apply_codec_compression(wf, codec="mp3", bitrate=64000),
            }
            for s_name, s_wf in variants.items():
                try:
                    ssc, sdt = score_waveform(model, s_wf, device=device, mode=mode)
                    stress_buckets[s_name][0].append(is_spoof)
                    stress_buckets[s_name][1].append(ssc)
                    stress_buckets[s_name][2].append(sdt)
                except Exception:
                    pass

    report: dict[str, Any] = {
        "mode": mode,
        "overall": compute_metrics(y_all, s_all, t_all, threshold=threshold),
        "long_gt_4_04s": compute_metrics(*long_tuple, threshold=threshold),
        "by_language": {
            k: compute_metrics(*v, threshold=threshold) for k, v in sorted(by_lang.items())
        },
        "by_dataset": {
            k: compute_metrics(*v, threshold=threshold) for k, v in sorted(by_ds.items())
        },
        "by_generator": {
            k: compute_metrics(*v, threshold=threshold) for k, v in sorted(by_gen.items())
        },
    }
    if stress_test:
        report["stress_tests"] = {
            k: compute_metrics(*v, threshold=threshold) for k, v in stress_buckets.items()
        }
    return report


def compare_reports(base: dict[str, Any], candidate: dict[str, Any]) -> dict[str, Any]:
    """Compute metric deltas (`candidate - baseline`) across evaluation modes."""
    deltas: dict[str, Any] = {}
    for mode in set(base.get("modes", {})) & set(candidate.get("modes", {})):
        bo = base["modes"][mode].get("overall", {})
        co = candidate["modes"][mode].get("overall", {})
        if not bo or not co or bo.get("n", 0) == 0 or co.get("n", 0) == 0:
            continue
        deltas[mode] = {
            "accuracy_delta": round(co["accuracy"] - bo["accuracy"], 4),
            "f1_delta": round(co["f1_score"] - bo["f1_score"], 4),
            "eer_delta": (
                round(co["eer"] - bo["eer"], 4)
                if co.get("eer") is not None and bo.get("eer") is not None
                else None
            ),
            "fpr_delta": round(
                co["fpr_genuine_flagged_as_spoof"] - bo["fpr_genuine_flagged_as_spoof"], 4
            ),
            "fnr_delta": round(
                co["fnr_spoof_missed_as_genuine"] - bo["fnr_spoof_missed_as_genuine"], 4
            ),
            "avg_ms_delta": round(
                co["inference_speed"]["avg_ms"] - bo["inference_speed"]["avg_ms"], 2
            ),
        }
    return deltas


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Evaluate baseline or fine-tuned AASIST on Phase 15 manifests.")
    parser.add_argument(
        "--checkpoint",
        default=str(BACKEND_ROOT / "app" / "models" / "aasist" / "AASIST.pth"),
        help="Path to AASIST .pth checkpoint",
    )
    parser.add_argument("--manifest", required=True, help="Path to JSONL manifest produced by prepare_manifest.py")
    parser.add_argument("--split", default="test", choices=("train", "val", "test", "all"))
    parser.add_argument("--mode", default="both", choices=("first_window", "full_recording", "both"))
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    parser.add_argument("--threshold", type=float, default=0.0)
    parser.add_argument("--stress-test", action="store_true", help="Run noise/mic/codec stress checks")
    parser.add_argument("--compare", default=None, help="Optional baseline evaluation JSON to compute deltas")
    parser.add_argument("--output", default=None, help="Output JSON report path")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    manifest_path = Path(args.manifest).resolve()
    ckpt_path = Path(args.checkpoint).resolve()
    records = load_manifest_records(manifest_path, args.split)
    if not records:
        raise RuntimeError(f"No rows matched split={args.split!r} in {manifest_path}")

    model = load_aasist_checkpoint(ckpt_path, device=args.device)
    modes = ["first_window", "full_recording"] if args.mode == "both" else [args.mode]

    out: dict[str, Any] = {
        "checkpoint": str(ckpt_path),
        "manifest": str(manifest_path),
        "split": args.split,
        "device": args.device,
        "num_records": len(records),
        "modes": {},
    }
    for m in modes:
        out["modes"][m] = evaluate_manifest(
            model,
            records,
            manifest_dir=manifest_path.parent,
            device=args.device,
            mode=m,
            threshold=args.threshold,
            stress_test=args.stress_test and m == modes[0],
        )

    if args.compare:
        baseline_json = json.loads(Path(args.compare).read_text(encoding="utf-8"))
        out["comparison_vs_baseline"] = compare_reports(baseline_json, out)

    rendered = json.dumps(out, indent=2)
    print(rendered)
    if args.output:
        Path(args.output).parent.mkdir(parents=True, exist_ok=True)
        Path(args.output).write_text(rendered + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
