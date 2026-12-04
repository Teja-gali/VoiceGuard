"""Safe loader and SHA-256 verification for the official AASIST checkpoint."""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

import torch

from app.models.aasist.architecture import Model as AASISTModel

# Official model_config from clovaai/aasist/config/AASIST.conf (NOT AASIST-L)
AASIST_D_ARGS: dict[str, Any] = {
    "architecture": "AASIST",
    "nb_samp": 64600,
    "first_conv": 128,
    "filts": [70, [1, 32], [32, 32], [32, 64], [64, 64]],
    "gat_dims": [64, 32],
    "pool_ratios": [0.5, 0.7, 0.5, 0.5],
    "temperatures": [2.0, 2.0, 100.0, 100.0],
}

_BACKEND_ROOT = Path(__file__).resolve().parents[3]


class ModelLoadError(RuntimeError):
    """Raised when the AASIST checkpoint cannot be verified or loaded."""


def resolve_checkpoint_path(checkpoint_path: str | Path) -> Path:
    """Resolve checkpoint path cleanly whether invoked from repo root or backend/."""
    path = Path(checkpoint_path)
    if path.is_absolute():
        return path
    return (_BACKEND_ROOT / path).resolve()


def verify_checkpoint_sha256(checkpoint_path: Path, expected_sha256: str) -> str:
    """Compute SHA-256 of checkpoint file and verify against expected digest."""
    hasher = hashlib.sha256()
    with checkpoint_path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            hasher.update(chunk)
    actual_sha256 = hasher.hexdigest().lower()
    expected_norm = expected_sha256.strip().lower()
    if actual_sha256 != expected_norm:
        raise ModelLoadError(
            f"Checkpoint SHA-256 mismatch for '{checkpoint_path}': "
            f"expected {expected_norm}, got {actual_sha256}."
        )
    return actual_sha256


def load_aasist_model(
    checkpoint_path: str | Path,
    *,
    device: str = "cpu",
    expected_sha256: str | None = None,
) -> AASISTModel:
    """Verify and load the official pretrained AASIST model in eval mode."""
    resolved_path = resolve_checkpoint_path(checkpoint_path)
    if not resolved_path.is_file():
        raise ModelLoadError(f"AASIST checkpoint file not found at '{resolved_path}'.")

    if expected_sha256:
        verify_checkpoint_sha256(resolved_path, expected_sha256)

    try:
        target_device = torch.device(device)
        model = AASISTModel(AASIST_D_ARGS)
        state_dict = torch.load(resolved_path, map_location="cpu", weights_only=True)
        if isinstance(state_dict, dict) and "state_dict" in state_dict:
            state_dict = state_dict["state_dict"]
        if not isinstance(state_dict, dict):
            raise ModelLoadError("Loaded checkpoint did not contain a valid state_dict mapping.")
        model.load_state_dict(state_dict, strict=True)
        model.to(target_device)
        model.eval()
        return model
    except ModelLoadError:
        raise
    except Exception as exc:
        raise ModelLoadError(f"Failed to load AASIST model from '{resolved_path}': {exc}") from exc
