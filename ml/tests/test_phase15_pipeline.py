"""Offline unit & parity tests for Phase 15 preprocessing, augmentation, leakage control, and metrics."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
ML_SCRIPTS = REPO_ROOT / "ml" / "scripts"
BACKEND_ROOT = REPO_ROOT / "backend"
NOTEBOOK_PATH = REPO_ROOT / "ml" / "notebooks" / "VoiceGuard_Phase15_AASIST_Finetuning.ipynb"

for p in (str(ML_SCRIPTS), str(BACKEND_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.utils.audio import pad_or_trim_waveform  # noqa: E402
from audio_preprocess import (  # noqa: E402
    AASIST_TARGET_SAMPLES,
    TARGET_SAMPLE_RATE,
    augment_waveform,
    pad_or_crop_window,
    segment_nonoverlap_end_aligned,
    standardize_to_16k_mono,
)
from evaluate_aasist import compare_reports, compute_metrics  # noqa: E402
from prepare_manifest import deduplicate_and_split_leakage_free  # noqa: E402


def test_preprocess_matches_backend_padding_and_16k_mono():
    t = np.linspace(0, 1.5, int(48000 * 1.5), endpoint=False, dtype=np.float32)
    stereo = np.stack([0.4 * np.sin(2 * np.pi * 220 * t), 0.2 * np.sin(2 * np.pi * 220 * t)], axis=1)
    wf_16k = standardize_to_16k_mono(stereo, 48000)
    assert wf_16k.ndim == 1
    assert wf_16k.dtype == np.float32
    assert abs(wf_16k.shape[0] - int(16000 * 1.5)) <= 4
    assert float(np.max(np.abs(wf_16k))) <= 1.0

    # Short clip repeat-tiling matches backend pad_or_trim_waveform
    ml_pad = pad_or_crop_window(wf_16k, crop_mode="first")
    be_pad, was_padded, _ = pad_or_trim_waveform(wf_16k, target_samples=AASIST_TARGET_SAMPLES, mode="repeat")
    assert was_padded is True
    assert ml_pad.shape == (AASIST_TARGET_SAMPLES,)
    np.testing.assert_allclose(ml_pad, be_pad, atol=1e-6)


def test_segment_and_augmentations_preserve_bounds():
    rng = np.random.default_rng(7)
    long_wf = (0.3 * np.sin(2 * np.pi * 180 * np.arange(TARGET_SAMPLE_RATE * 9) / TARGET_SAMPLE_RATE)).astype(np.float32)
    windows = segment_nonoverlap_end_aligned(long_wf)
    assert len(windows) >= 2
    assert all(w.shape == (AASIST_TARGET_SAMPLES,) for w, _ in windows)

    # Random crop during training produces valid fixed window
    rand_win = pad_or_crop_window(long_wf, crop_mode="random", rng=rng)
    assert rand_win.shape == (AASIST_TARGET_SAMPLES,)

    # Augmentations keep float32 [-1.0, 1.0] without NaN/Inf
    aug_wf, meta = augment_waveform(
        rand_win, rng=rng, noise_prob=1.0, codec_prob=1.0, mic_prob=1.0, allow_av_codec=True
    )
    assert aug_wf.dtype == np.float32
    assert aug_wf.shape[0] > 0
    assert np.all(np.isfinite(aug_wf))
    assert float(np.max(np.abs(aug_wf))) <= 1.0
    assert len(meta["augmentations"]) == 3


def test_union_find_prevents_speaker_ref_and_hash_leakage():
    # Linked records share either speaker IDs or source reference filenames across genuine & spoof
    rows = []
    for spk_idx in range(12):
        spk = str(1000 + spk_idx)
        ref_file = f"844424930-{spk}-f.wav"
        # Genuine speaker sample
        rows.append(
            {
                "sample_id": f"gen_{spk_idx}_a",
                "audio_path": f"audio/genuine/te/gen_{spk_idx}_a.wav",
                "label": 1,
                "language": "te",
                "source_dataset": "ai4bharat/Kathbath",
                "generative_model": "genuine_human",
                "source_speaker_id": spk,
                "target_speaker_id": None,
                "source_reference_audio": ref_file,
                "target_reference_audio": None,
                "audio_md5": f"hash_gen_{spk_idx}_a",
            }
        )
        # Synthetic VC sample referencing SAME speaker via Target Speaker ID
        rows.append(
            {
                "sample_id": f"syn_{spk_idx}_a",
                "audio_path": f"audio/spoof/te/syn_{spk_idx}_a.wav",
                "label": 0,
                "language": "te",
                "source_dataset": "vdivyasharma/IndicSynth",
                "generative_model": "freevc24",
                "source_speaker_id": str(2000 + (spk_idx % 4)),
                "target_speaker_id": spk,
                "source_reference_audio": f"src_{spk_idx % 4}.wav",
                "target_reference_audio": ref_file,
                "audio_md5": f"hash_syn_{spk_idx}_a",
            }
        )
    # Add an exact MD5 duplicate and a path-collision duplicate that must both be removed
    dup = dict(rows[0])
    dup["sample_id"] = "gen_0_dup"
    rows.append(dup)
    path_dup = dict(rows[1])
    path_dup["sample_id"] = "syn_0_path_dup"
    path_dup["audio_md5"] = "different_hash_same_path"
    rows.append(path_dup)

    split_rows, audit = deduplicate_and_split_leakage_free(rows, val_ratio=0.15, test_ratio=0.20, seed=42)
    assert audit["duplicates_removed"] == 2
    assert audit["zero_speaker_leakage_verified"] is True
    assert audit["zero_reference_leakage_verified"] is True
    assert audit["zero_duplicate_hash_leakage_verified"] is True
    assert len(split_rows) == 24


def test_metrics_and_baseline_comparison():
    y_true = [1, 1, 1, 0, 0, 0]
    base_scores = [2.0, -0.5, 1.0, -2.0, 0.5, -1.0]
    cand_scores = [3.0, 1.5, 2.0, -3.0, -0.5, -2.0]
    m_base = compute_metrics(y_true, base_scores, [10.0] * 6)
    m_cand = compute_metrics(y_true, cand_scores, [8.0] * 6)
    assert m_base["accuracy"] == 0.6667
    assert m_cand["accuracy"] == 1.0
    assert m_cand["eer"] == 0.0
    delta = compare_reports(
        {"modes": {"first_window": {"overall": m_base}}},
        {"modes": {"first_window": {"overall": m_cand}}},
    )
    assert delta["first_window"]["accuracy_delta"] > 0.3
    assert delta["first_window"]["fpr_delta"] < 0


def test_colab_kaggle_notebook_is_valid_json():
    nb = json.loads(NOTEBOOK_PATH.read_text(encoding="utf-8"))
    assert nb["nbformat"] == 4
    assert len(nb["cells"]) >= 6
