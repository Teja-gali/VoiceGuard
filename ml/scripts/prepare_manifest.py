"""Selective streaming dataset preparer and zero-leakage splitter for Phase 15.

Streams or fetches selective row ranges from Hugging Face (never downloading
full multi-hundred-GB repositories), standardizes audio to 16 kHz mono WAV,
preserves speaker/dataset/language/generator metadata, deduplicates audio hashes,
and enforces strict speaker + reference-recording disjoint train/val/test splits
via Union-Find connected components.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from audio_preprocess import TARGET_SAMPLE_RATE, decode_audio_bytes_to_16k_mono  # noqa: E402

REF_SPEAKER_RE = re.compile(r"-(\d+)-[mf]\b", re.IGNORECASE)

# Dataset presets (counts are total clips split 50% genuine / 50% spoof)
PRESET_TARGETS: dict[str, dict[str, dict[str, int]]] = {
    "micro_smoke": {
        "spoof": {"te": 2, "hi": 2, "ta": 2, "en": 2},
        "genuine": {"te": 2, "hi": 2, "ta": 2, "en": 2},
    },
    "pilot": {
        "spoof": {"te": 175, "hi": 175, "ta": 175, "en": 75},
        "genuine": {"te": 175, "hi": 175, "ta": 175, "en": 75},
    },
    "balanced_30k": {
        "spoof": {"te": 4000, "hi": 4000, "ta": 4000, "en": 3000},
        "genuine": {"te": 4000, "hi": 4000, "ta": 4000, "en": 3000},
    },
}

INDICSYNTH_TOTAL_ROWS = {"te": 169896, "hi": 205938, "ta": 282312}
INDICSYNTH_CONFIG = {"te": "Telugu", "hi": "Hindi", "ta": "Tamil"}


def _http_get_json(url: str, *, hf_token: str | None = None, timeout: float = 30.0) -> dict[str, Any]:
    headers = {"User-Agent": "VoiceGuard-Phase15-Prep/1.0"}
    if hf_token:
        headers["Authorization"] = f"Bearer {hf_token}"
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 401, 403, 404):
                raise RuntimeError(f"HTTP {exc.code} GET {url}") from exc
            last_err = exc
            time.sleep(1.5 * (attempt + 1))
        except Exception as exc:
            last_err = exc
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Failed JSON GET {url}: {last_err}")


def _http_get_bytes(url: str, *, hf_token: str | None = None, timeout: float = 30.0) -> bytes:
    headers = {"User-Agent": "VoiceGuard-Phase15-Prep/1.0"}
    if hf_token and "datasets-server.huggingface.co" not in url:
        headers["Authorization"] = f"Bearer {hf_token}"
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except Exception as exc:
            last_err = exc
            time.sleep(1.0 * (attempt + 1))
    raise RuntimeError(f"Failed binary GET {url}: {last_err}")


def fetch_hf_rows_page(
    dataset: str,
    config: str,
    split: str,
    offset: int,
    length: int = 100,
    *,
    hf_token: str | None = None,
) -> list[dict[str, Any]]:
    enc_ds = urllib.parse.quote(dataset, safe="/")
    enc_cfg = urllib.parse.quote(config, safe="")
    enc_spl = urllib.parse.quote(split, safe="")
    url = (
        f"https://datasets-server.huggingface.co/rows"
        f"?dataset={enc_ds}&config={enc_cfg}&split={enc_spl}"
        f"&offset={int(offset)}&length={int(length)}"
    )
    payload = _http_get_json(url, hf_token=hf_token)
    return [entry["row"] for entry in payload.get("rows", [])]


def _save_standardized_wav(
    audio_bytes: bytes,
    out_wav_path: Path,
    *,
    min_sec: float = 0.5,
    max_sec: float = 60.0,
) -> tuple[float, str] | None:
    """Decode raw bytes to 16 kHz mono PCM_16 WAV; return `(duration_sec, md5)` or None if invalid."""
    wf, _ = decode_audio_bytes_to_16k_mono(audio_bytes, filename=out_wav_path.name)
    dur = wf.shape[0] / float(TARGET_SAMPLE_RATE)
    if dur < min_sec or dur > max_sec:
        return None
    rms = float(np.sqrt(np.mean(np.square(wf, dtype=np.float64))))
    if rms < 1e-4:
        return None

    out_wav_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(out_wav_path), wf, TARGET_SAMPLE_RATE, subtype="PCM_16", format="WAV")
    md5 = hashlib.md5(wf.tobytes()).hexdigest()
    return round(dur, 4), md5


def _extract_speaker_from_filename(ref_name: str | None) -> str | None:
    if not ref_name:
        return None
    m = REF_SPEAKER_RE.search(ref_name)
    return m.group(1) if m else None


def _normalize_spk(val: Any) -> str | None:
    if val is None:
        return None
    if isinstance(val, float) and np.isnan(val):
        return None
    if isinstance(val, float) and val.is_integer():
        return str(int(val))
    clean = str(val).strip()
    return clean if clean and clean.lower() != "nan" else None


def _collect_indicsynth_lang(
    lang_code: str,
    target_count: int,
    out_audio_dir: Path,
    *,
    hf_token: str | None = None,
    seed: int = 42,
) -> list[dict[str, Any]]:
    """Sample IndicSynth across evenly spread fractional offsets covering all generators."""
    cfg = INDICSYNTH_CONFIG[lang_code]
    total_rows = INDICSYNTH_TOTAL_ROWS[lang_code]
    rng = np.random.default_rng(seed + sum(ord(c) for c in lang_code))

    # Evenly distribute sample quota across all shards/generators (0.00-0.50 freevc24, 0.51-0.99 xtts_v2)
    n_pages = max(2, min(400, (target_count + 9) // 10))
    page_offsets = sorted(
        {
            max(0, min(total_rows - 20, int(frac * (total_rows - 20))))
            for frac in np.linspace(0.0, 0.99, num=n_pages)
        }
    )
    page_quota = max(1, (target_count + len(page_offsets) - 1) // len(page_offsets))

    records: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for offset in page_offsets:
        if len(records) >= target_count:
            break
        batch_len = min(50, total_rows - offset)
        rows = fetch_hf_rows_page("vdivyasharma/IndicSynth", cfg, "train", offset, batch_len, hf_token=hf_token)
        rng.shuffle(rows)
        taken_here = 0
        for row_i, row in enumerate(rows):
            if len(records) >= target_count or taken_here >= page_quota:
                break
            audio_list = row.get("audio") or []
            if not audio_list:
                continue
            sample_id = f"indicsynth_{lang_code}_{offset}_{row_i}"
            if sample_id in seen_ids:
                continue
            seen_ids.add(sample_id)

            src_url = audio_list[0]["src"]
            raw_bytes = _http_get_bytes(src_url, hf_token=hf_token)
            wav_rel = Path("audio") / "spoof" / lang_code / f"{sample_id}.wav"
            saved = _save_standardized_wav(raw_bytes, out_audio_dir.parent / wav_rel)
            if saved is None:
                continue
            dur_sec, md5 = saved
            taken_here += 1

            src_ref = str(row.get("Source Reference Audio") or "").strip() or None
            tgt_ref = str(row.get("Target Reference Audio") or "").strip() or None
            src_spk = _normalize_spk(row.get("Source Speaker_ID")) or _extract_speaker_from_filename(src_ref)
            tgt_spk = _normalize_spk(row.get("Target Speaker ID")) or _extract_speaker_from_filename(tgt_ref)

            records.append(
                {
                    "sample_id": sample_id,
                    "audio_path": str(wav_rel).replace("\\", "/"),
                    "label": 0,  # 0 = spoof, 1 = genuine (matches AASIST logits indices)
                    "class_name": "spoof",
                    "language": lang_code,
                    "source_dataset": "vdivyasharma/IndicSynth",
                    "generative_model": str(row.get("Generative Model") or "unknown"),
                    "source_speaker_id": src_spk,
                    "target_speaker_id": tgt_spk,
                    "source_reference_audio": src_ref,
                    "target_reference_audio": tgt_ref,
                    "gender": row.get("Gender"),
                    "duration_sec": dur_sec,
                    "audio_md5": md5,
                }
            )
    return records


def _collect_kathbath_or_indictts_lang(
    lang_code: str,
    target_count: int,
    out_audio_dir: Path,
    *,
    hf_token: str | None = None,
    prefer_kathbath: bool = True,
) -> list[dict[str, Any]]:
    """Fetch genuine Indian speech from ai4bharat/Kathbath (if HF_TOKEN set) or open IndicTTS fallback."""
    kath_cfg = {"te": "telugu", "hi": "hindi", "ta": "tamil"}[lang_code]
    indictts_repo = {
        "te": "SPRINGLab/IndicTTS_Telugu",
        "hi": "SPRINGLab/IndicTTS-Hindi",
        "ta": "SPRINGLab/IndicTTS_Tamil",
    }[lang_code]

    rows_source = None
    ds_name = ""
    if prefer_kathbath and hf_token:
        try:
            probe = fetch_hf_rows_page("ai4bharat/Kathbath", kath_cfg, "train", 0, 5, hf_token=hf_token)
            if probe:
                rows_source = ("ai4bharat/Kathbath", kath_cfg, "train")
                ds_name = "ai4bharat/Kathbath"
        except Exception:
            rows_source = None

    if rows_source is None:
        rows_source = (indictts_repo, "default", "train")
        ds_name = indictts_repo

    records: list[dict[str, Any]] = []
    offset = 0
    step = 40
    max_scan = 20000
    while len(records) < target_count and offset < max_scan:
        batch = fetch_hf_rows_page(*rows_source, offset=offset, length=min(50, target_count - len(records) + 15), hf_token=hf_token)
        if not batch:
            break
        for idx, row in enumerate(batch):
            if len(records) >= target_count:
                break
            audio_list = row.get("audio") or []
            if not audio_list:
                continue
            raw_bytes = _http_get_bytes(audio_list[0]["src"], hf_token=hf_token)
            sample_id = f"{ds_name.split('/')[-1].lower()}_{lang_code}_{offset}_{idx}"
            wav_rel = Path("audio") / "genuine" / lang_code / f"{sample_id}.wav"
            saved = _save_standardized_wav(raw_bytes, out_audio_dir.parent / wav_rel)
            if saved is None:
                continue
            dur_sec, md5 = saved

            fname = str(row.get("fname") or row.get("path") or audio_list[0].get("path") or "").strip() or None
            spk_id = (
                _normalize_spk(row.get("speaker_id"))
                or _extract_speaker_from_filename(fname)
                or f"{ds_name.split('/')[-1]}_{lang_code}_g{row.get('gender', 'u')}"
            )
            records.append(
                {
                    "sample_id": sample_id,
                    "audio_path": str(wav_rel).replace("\\", "/"),
                    "label": 1,
                    "class_name": "genuine",
                    "language": lang_code,
                    "source_dataset": ds_name,
                    "generative_model": "genuine_human",
                    "source_speaker_id": spk_id,
                    "target_speaker_id": None,
                    "source_reference_audio": Path(fname).name if fname else None,
                    "target_reference_audio": None,
                    "gender": row.get("gender"),
                    "duration_sec": dur_sec,
                    "audio_md5": md5,
                }
            )
        offset += step
    return records


def _allocate_quotas(specs: list[tuple[str, str, str]], total: int) -> list[tuple[str, str, str, int]]:
    base, rem = divmod(max(0, total), len(specs))
    return [(*spec, base + (1 if i < rem else 0)) for i, spec in enumerate(specs)]


def _collect_english_mixed(
    label_val: int,
    target_count: int,
    out_audio_dir: Path,
    *,
    hf_token: str | None = None,
) -> list[dict[str, Any]]:
    """Fetch open English genuine (`label=1`) and spoof (`label=0`) speech across 4 corpora."""
    if label_val == 0:
        sources = _allocate_quotas(
            [
                ("SpeechAntiSpoofingBenchmarks/ASVspoof2019_LA", "default", "test"),
                ("SpeechAntiSpoofingBenchmarks/ASVspoof2021_DF", "default", "test"),
                ("SpeechAntiSpoofingBenchmarks/InTheWild", "default", "test"),
            ],
            target_count,
        )
    else:
        sources = _allocate_quotas(
            [
                ("openslr/librispeech_asr", "all", "train.clean.100"),
                ("openslr/librispeech_asr", "all", "train.other.500"),
                ("SpeechAntiSpoofingBenchmarks/InTheWild", "default", "test"),
                ("SpeechAntiSpoofingBenchmarks/ASVspoof2021_DF", "default", "test"),
            ],
            target_count,
        )

    records: list[dict[str, Any]] = []
    cls_name = "genuine" if label_val == 1 else "spoof"
    for ds, cfg, spl, quota in sources:
        if quota <= 0:
            continue
        collected = 0
        offset = 0 if "librispeech" in ds else 100
        while collected < quota and offset < 40000:
            rows = fetch_hf_rows_page(ds, cfg, spl, offset=offset, length=60, hf_token=hf_token)
            if not rows:
                break
            for idx, row in enumerate(rows):
                if collected >= quota:
                    break
                if "SpeechAntiSpoofingBenchmarks" in ds:
                    # SpeechAntiSpoofingBenchmarks convention: 0 = bonafide/genuine, 1 = spoof
                    row_is_genuine = int(row["label"]) == 0
                    if (label_val == 1 and not row_is_genuine) or (label_val == 0 and row_is_genuine):
                        continue
                audio_list = row.get("audio") or []
                if not audio_list:
                    continue
                raw_bytes = _http_get_bytes(audio_list[0]["src"], hf_token=hf_token)
                ds_slug = ds.split("/")[-1].lower()
                spl_slug = re.sub(r"[^a-z0-9]+", "_", spl.lower()).strip("_")
                sample_id = f"{ds_slug}_{cfg}_{spl_slug}_{cls_name}_{offset}_{idx}"
                wav_rel = Path("audio") / cls_name / "en" / f"{sample_id}.wav"
                saved = _save_standardized_wav(raw_bytes, out_audio_dir.parent / wav_rel)
                if saved is None:
                    continue
                dur_sec, md5 = saved

                notes = {}
                if isinstance(row.get("notes"), str):
                    try:
                        notes = json.loads(row["notes"])
                    except Exception:
                        notes = {}
                spk_id = (
                    _normalize_spk(notes.get("speaker_id") or notes.get("speaker") or row.get("speaker_id"))
                    or f"{ds_slug}_spk_{offset}_{idx}"
                )
                gen_model = (
                    "genuine_human"
                    if label_val == 1
                    else str(notes.get("attack_id") or notes.get("vocoder") or ds_slug)
                )
                records.append(
                    {
                        "sample_id": sample_id,
                        "audio_path": str(wav_rel).replace("\\", "/"),
                        "label": label_val,
                        "class_name": cls_name,
                        "language": "en",
                        "source_dataset": f"{ds}:{cfg}" if cfg != "default" else ds,
                        "generative_model": gen_model,
                        "source_speaker_id": f"{ds_slug}::{spk_id}",
                        "target_speaker_id": None,
                        "source_reference_audio": str(row.get("path") or row.get("id") or sample_id),
                        "target_reference_audio": None,
                        "gender": None,
                        "duration_sec": dur_sec,
                        "audio_md5": md5,
                    }
                )
                collected += 1
            offset += 250 if "ASVspoof" in ds or "InTheWild" in ds else 60
    return records


def deduplicate_and_split_leakage_free(
    records: list[dict[str, Any]],
    *,
    val_ratio: float = 0.10,
    test_ratio: float = 0.15,
    seed: int = 42,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Deduplicate by audio MD5 and assign splits via Union-Find speaker/ref groups."""
    # 1. Deduplicate identical 16 kHz mono waveforms & guard against path collisions
    seen_md5: set[str] = set()
    seen_paths: set[str] = set()
    unique: list[dict[str, Any]] = []
    dup_count = 0
    for rec in records:
        md5 = rec.get("audio_md5") or rec["sample_id"]
        apath = rec.get("audio_path") or ""
        if md5 in seen_md5 or (apath and apath in seen_paths):
            dup_count += 1
            continue
        seen_md5.add(md5)
        if apath:
            seen_paths.add(apath)
        unique.append(dict(rec))

    # 2. Union-Find over speakers + source/target reference recordings
    parent = list(range(len(unique)))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    token_owner: dict[str, int] = {}
    for idx, rec in enumerate(unique):
        lang = rec["language"]
        tokens: list[str] = []
        if rec.get("source_speaker_id"):
            tokens.append(f"{lang}::spk::{rec['source_speaker_id']}")
        if rec.get("target_speaker_id"):
            tokens.append(f"{lang}::spk::{rec['target_speaker_id']}")
        if rec.get("source_reference_audio"):
            tokens.append(f"{lang}::ref::{Path(rec['source_reference_audio']).stem}")
        if rec.get("target_reference_audio"):
            tokens.append(f"{lang}::ref::{Path(rec['target_reference_audio']).stem}")
        if not tokens:
            tokens.append(f"solo::{rec['sample_id']}")
        for tok in tokens:
            if tok in token_owner:
                union(idx, token_owner[tok])
            else:
                token_owner[tok] = idx

    groups: dict[int, list[int]] = defaultdict(list)
    for idx in range(len(unique)):
        groups[find(idx)].append(idx)

    # Sort groups largest-first with deterministic tie-breaker for balanced greedy bin-packing
    rng = np.random.default_rng(seed)
    group_list = list(groups.values())
    order = rng.permutation(len(group_list))
    group_list = sorted((group_list[i] for i in order), key=len, reverse=True)

    train_ratio = 1.0 - val_ratio - test_ratio
    target_ratios = {"train": train_ratio, "val": val_ratio, "test": test_ratio}
    total_n = max(1, len(unique))
    split_counts: dict[str, int] = {"train": 0, "val": 0, "test": 0}
    split_cls: dict[tuple[str, int], int] = defaultdict(int)

    for grp in group_list:
        grp_labels = Counter(unique[i]["label"] for i in grp)
        best_split = "train"
        best_score = -1e18
        for spl in ("val", "test", "train"):
            deficit = target_ratios[spl] * total_n - split_counts[spl]
            # Encourage label balance per split
            cls_bal = sum(
                (target_ratios[spl] * total_n * 0.5 - split_cls[(spl, lbl)]) * cnt
                for lbl, cnt in grp_labels.items()
            )
            score = deficit * 10.0 + cls_bal * 0.1
            if score > best_score:
                best_score = score
                best_split = spl
        split_counts[best_split] += len(grp)
        for i in grp:
            unique[i]["split"] = best_split
            split_cls[(best_split, unique[i]["label"])] += 1

    # 3. Hard zero-leakage assertion across train / val / test
    spks_by_split: dict[str, set[str]] = defaultdict(set)
    refs_by_split: dict[str, set[str]] = defaultdict(set)
    hashes_by_split: dict[str, set[str]] = defaultdict(set)
    for rec in unique:
        spl = rec["split"]
        lang = rec["language"]
        hashes_by_split[spl].add(rec["audio_md5"])
        for sk in (rec.get("source_speaker_id"), rec.get("target_speaker_id")):
            if sk:
                spks_by_split[spl].add(f"{lang}::{sk}")
        for rk in (rec.get("source_reference_audio"), rec.get("target_reference_audio")):
            if rk:
                refs_by_split[spl].add(f"{lang}::{Path(rk).stem}")

    for a, b in (("train", "val"), ("train", "test"), ("val", "test")):
        assert not (spks_by_split[a] & spks_by_split[b]), f"Speaker leakage between {a} & {b}!"
        assert not (refs_by_split[a] & refs_by_split[b]), f"Reference recording leakage between {a} & {b}!"
        assert not (hashes_by_split[a] & hashes_by_split[b]), f"Audio hash leakage between {a} & {b}!"

    audit = {
        "total_collected": len(records),
        "duplicates_removed": dup_count,
        "total_unique": len(unique),
        "connected_components": len(group_list),
        "split_counts": dict(Counter(r["split"] for r in unique)),
        "class_by_split": {
            f"{spl}_{'genuine' if lbl == 1 else 'spoof'}": cnt
            for (spl, lbl), cnt in sorted(split_cls.items())
        },
        "language_by_split": {
            f"{spl}_{lang}": cnt
            for (spl, lang), cnt in sorted(Counter((r["split"], r["language"]) for r in unique).items())
        },
        "zero_speaker_leakage_verified": True,
        "zero_reference_leakage_verified": True,
        "zero_duplicate_hash_leakage_verified": True,
    }
    return unique, audit


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Prepare Phase 15 selective streaming manifest.")
    parser.add_argument(
        "--preset",
        choices=tuple(PRESET_TARGETS.keys()),
        default="pilot",
        help="Dataset size preset (use 'micro_smoke' or 'pilot' on laptops; 'balanced_30k' on Colab/Kaggle)",
    )
    parser.add_argument(
        "--out-dir",
        default=str(Path(__file__).resolve().parents[1] / "data" / "pilot"),
        help="Target output directory (excluded from Git via .gitignore)",
    )
    parser.add_argument(
        "--prefer-kathbath",
        action="store_true",
        help="Use gated ai4bharat/Kathbath for Indian genuine speech when HF_TOKEN is configured",
    )
    parser.add_argument("--seed", type=int, default=42)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    out_dir = Path(args.out_dir).resolve()
    audio_dir = out_dir / "audio"
    hf_token = (os.environ.get("HF_TOKEN") or "").strip() or None
    targets = PRESET_TARGETS[args.preset]

    collected: list[dict[str, Any]] = []
    for lang in ("te", "hi", "ta"):
        collected.extend(
            _collect_indicsynth_lang(
                lang,
                targets["spoof"][lang],
                audio_dir,
                hf_token=hf_token,
                seed=args.seed,
            )
        )
        collected.extend(
            _collect_kathbath_or_indictts_lang(
                lang,
                targets["genuine"][lang],
                audio_dir,
                hf_token=hf_token,
                prefer_kathbath=args.prefer_kathbath,
            )
        )

    collected.extend(
        _collect_english_mixed(0, targets["spoof"]["en"], audio_dir, hf_token=hf_token)
    )
    collected.extend(
        _collect_english_mixed(1, targets["genuine"]["en"], audio_dir, hf_token=hf_token)
    )

    final_rows, audit = deduplicate_and_split_leakage_free(collected, seed=args.seed)
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = out_dir / "manifest.jsonl"
    manifest_path.write_text(
        "\n".join(json.dumps(r) for r in final_rows) + ("\n" if final_rows else ""),
        encoding="utf-8",
    )
    audit_path = out_dir / "leakage_audit.json"
    audit_path.write_text(json.dumps(audit, indent=2) + "\n", encoding="utf-8")

    print(f"Manifest written: {manifest_path} ({len(final_rows)} unique clips)")
    print(json.dumps(audit, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
