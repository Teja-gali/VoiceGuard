"""Official AASIST model package (clovaai/aasist, MIT License)."""

from app.models.aasist.architecture import Model as AASISTModel
from app.models.aasist.loader import (
    AASIST_D_ARGS,
    ModelLoadError,
    load_aasist_model,
    resolve_checkpoint_path,
    verify_checkpoint_sha256,
)

__all__ = [
    "AASISTModel",
    "AASIST_D_ARGS",
    "ModelLoadError",
    "load_aasist_model",
    "resolve_checkpoint_path",
    "verify_checkpoint_sha256",
]
