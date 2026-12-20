"""Offline paired evaluation. No network, storage of raw audio, or automatic calibration."""
import argparse
import hashlib
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def samples(source, split):
    if source.suffix.lower() == ".zip":
        with zipfile.ZipFile(source) as z:
            for line in z.read("parity_cases.jsonl").decode().splitlines():
                if not line.strip():
                    continue
                case = json.loads(line)
                if case["window_mode"] != "full_recording":
                    continue
                name = "audio_root/" + case["relative_path"].replace(chr(92), "/")
                if z.getinfo(name).file_size > 16000000:
                    raise ValueError("Unexpected parity WAV size")
                yield case, z.read(name)
    else:
        for line in source.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            item = json.loads(line)
            if item["split"] != split:
                continue
            path = (source.parent / item["audio_path"]).resolve()
            if not path.is_relative_to(source.parent.resolve()):
                raise ValueError("Audio must be inside the manifest directory")
            yield dict(item, ground_truth_label={1: "genuine", 0: "spoof"}[item["label"]]), path.read_bytes()


def metrics(rows, key):
    pairs = [(r["truth"], r[key]) for r in rows]
    return {
        "n": len(pairs),
        "human": sum(y == "genuine" for y, p in pairs),
        "spoof": sum(y == "spoof" for y, p in pairs),
        "correct": sum(y == p for y, p in pairs),
        "false_alarms": pairs.count(("genuine", "spoof")),
        "missed_spoofs": pairs.count(("spoof", "genuine")),
        "inconclusive": sum(p == "inconclusive" for y, p in pairs),
        "decisive_coverage": sum(p != "inconclusive" for y, p in pairs) / len(rows),
        "correct_fraction_all": sum(y == p for y, p in pairs) / len(rows),
    }


def summary(rows):
    modes = ["quick", "full", "candidate"]
    if all("wav2vec" in r for r in rows):
        modes.append("wav2vec")
    result = {key: metrics(rows, key) for key in modes}
    for key in ("full", "candidate"):
        paired = [r for r in rows if "inconclusive" not in (r["quick"], r[key])]
        result[key]["both_decisive"] = len(paired)
        result[key]["opposite_to_quick"] = sum(r["quick"] != r[key] for r in paired)
    return result


def perturb(audio, variant, digest):
    """Apply a controlled stress case only after verifying the clean clip."""
    import io
    import numpy as np
    import soundfile as sf
    from app.utils.audio import preprocess_uploaded_audio

    x = audio.waveform.astype(np.float64)
    if variant == "silence":
        x = np.pad(x, (0, audio.sample_rate * 2))
    elif variant == "noise":
        rng = np.random.default_rng(int(digest[:16], 16))
        noise = rng.standard_normal(len(x))
        x += noise * np.sqrt(np.mean(x*x) / np.mean(noise*noise)) * 10**(-15/20)
        x /= max(1., np.max(np.abs(x)))
    else:
        raise ValueError(variant)
    buf = io.BytesIO()
    sf.write(buf, x, audio.sample_rate, format="WAV", subtype="FLOAT")
    return preprocess_uploaded_audio(buf.getvalue(), include_aasist_window=True)


def evaluate(service, source, split, reference, variant="clean"):
    from app.utils.audio import preprocess_uploaded_audio
    rows, seen = [], set()
    for case, data in samples(source, split):
        audio = preprocess_uploaded_audio(data, include_aasist_window=True)
        digest = hashlib.sha256(audio.waveform.astype("<f4").tobytes()).hexdigest()
        if digest in seen or digest != case.get("waveform_sha256", digest):
            raise ValueError("Duplicate or mismatched waveform: " + case["sample_id"])
        seen.add(digest)
        if variant != "clean":
            audio = perturb(audio, variant, digest)
        row = dict(language=case["language"], truth=case["ground_truth_label"],
                   seconds=audio.duration_sec, sample_id=case["sample_id"])
        if row["truth"] not in ("genuine", "spoof"):
            raise ValueError("Unknown label")
        for key in ("quick", "full", "candidate"):
            pred = service.analyze_preprocessed(
                audio, analysis_mode="first_window" if key == "quick" else "full_recording",
                evaluate_candidate=key == "candidate",
            )
            row[key] = "inconclusive" if pred["is_inconclusive"] else pred["result"]
            row[key + "_raw"] = pred["result"]
            row[key + "_margin"] = pred["logit_margin"]
            row[key + "_ms"] = pred["processing_time_ms"]
            if key == "full":
                row["windows"] = pred["window_scores"]
                row["quality"] = pred["audio_quality"]["overall_quality"]
            if key == "candidate":
                row["basis"] = pred["rule_based_risk"]["basis"]
        if reference is not None:
            ref = reference[digest]
            if ref["ground_truth_label"] != row["truth"]:
                raise ValueError("Reference label mismatch")
            row["wav2vec"] = {"bonafide": "genuine", "spoof": "spoof"}[ref["predicted_label"]]
        rows.append(row)
    if not rows:
        raise ValueError("No clips in selected split")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Phase 15.3 ZIP or Phase 15 manifest.jsonl")
    parser.add_argument("--variant", choices=["clean", "noise", "silence"], default="clean")
    parser.add_argument("--split", choices=["test", "val"], default="test")
    parser.add_argument("--reference", type=Path, help="Optional fairseq_reference_logits.json")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--checkpoint", type=Path, default=ROOT / "app/models/aasist/AASIST.pth")
    args = parser.parse_args()
    if args.out.exists():
        parser.error("Please choose a new output filename")
    from app.services.deepfake_service import DeepfakeService
    model = DeepfakeService(checkpoint_path=str(args.checkpoint.resolve()))
    model.load()
    ref = None
    payload = None
    if args.variant != "clean":
        if args.reference:
            parser.error("Clean reference predictions cannot be reused on modified audio")
    elif args.reference:
        payload = json.loads(args.reference.read_text(encoding="utf-8"))
    elif args.source.suffix.lower() == ".zip":
        with zipfile.ZipFile(args.source) as bundle:
            if "native_reference.json" in bundle.namelist():
                payload = json.loads(bundle.read("native_reference.json"))
    if payload is not None:
        if payload.get("revision") != "9a13264b5dcc827a8d5a4f8e01fccefa392f886b":
            raise ValueError("Expected Phase 15.3 checkpoint")
        ref = {r["waveform_sha256"]: r for r in payload["records"]
               if r["window_mode"] == "full_recording"}
    rows = evaluate(model, args.source, args.split, ref, args.variant)
    report = {
        "variant": args.variant,
        "split": "parity pilot" if args.source.suffix.lower() == ".zip" else args.split,
        "checkpoint_sha256": hashlib.sha256(args.checkpoint.read_bytes()).hexdigest(),
        "reference_revision": payload["revision"] if payload else None,
        "reference_framework": payload.get("framework") if payload else None,
        "overall": summary(rows),
        "languages": {lang: summary([r for r in rows if r["language"] == lang])
                      for lang in sorted({r["language"] for r in rows})},
        "clips": rows,
    }
    with args.out.open("x", encoding="utf-8") as target:
        json.dump(report, target, indent=2, allow_nan=False)
    print(json.dumps(report["overall"], indent=2))


if __name__ == "__main__":
    main()
