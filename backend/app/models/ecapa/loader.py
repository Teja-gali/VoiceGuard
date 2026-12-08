"""Offline loader and SHA-256 verification for SpeechBrain ECAPA-TDNN (VoxCeleb)."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

from speechbrain.inference.speaker import SpeakerRecognition
from speechbrain.utils.fetching import LocalStrategy

from app.models.aasist.loader import ModelLoadError, resolve_checkpoint_path, verify_checkpoint_sha256

REQUIRED_ECAPA_FILES: tuple[str, ...] = (
    "hyperparams.yaml",
    "embedding_model.ckpt",
    "classifier.ckpt",
    "mean_var_norm_emb.ckpt",
    "label_encoder.txt",
)


class EcapaLoadError(ModelLoadError):
    """Raised when the pretrained ECAPA-TDNN model cannot be verified or loaded."""


def load_ecapa_model(
    model_dir: str | Path,
    *,
    device: str = "cpu",
    embedding_sha256: str | None = None,
    classifier_sha256: str | None = None,
) -> SpeakerRecognition:
    """Verify required local checkpoint files and load ECAPA-TDNN offline in eval mode."""
    resolved_dir = resolve_checkpoint_path(model_dir)
    if not resolved_dir.is_dir():
        raise EcapaLoadError(f"ECAPA model directory not found at '{resolved_dir}'.")

    for filename in REQUIRED_ECAPA_FILES:
        file_path = resolved_dir / filename
        if not file_path.is_file():
            raise EcapaLoadError(f"Required ECAPA model file missing: '{file_path}'.")

    try:
        if embedding_sha256:
            verify_checkpoint_sha256(resolved_dir / "embedding_model.ckpt", embedding_sha256)
        if classifier_sha256:
            verify_checkpoint_sha256(resolved_dir / "classifier.ckpt", classifier_sha256)
    except ModelLoadError as exc:
        raise EcapaLoadError(str(exc)) from exc

    try:
        # Keep cache directories writable on read-only serverless filesystems (/var/task).
        tmp_root = Path(tempfile.gettempdir())
        os.environ.setdefault("HF_HOME", str(tmp_root / "voiceguard_hf_cache"))
        os.environ.setdefault("TORCH_HOME", str(tmp_root / "voiceguard_torch_cache"))
        # savedir=None with LocalStrategy.NO_LINK performs zero writes into resolved_dir.
        model = SpeakerRecognition.from_hparams(
            source=str(resolved_dir),
            savedir=None,
            overrides={"pretrained_path": str(resolved_dir)},
            run_opts={"device": device},
            local_strategy=LocalStrategy.NO_LINK,
        )
        model.eval()
        return model
    except Exception as exc:
        raise EcapaLoadError(f"Failed to load ECAPA-TDNN model from '{resolved_dir}': {exc}") from exc
