"""Pretrained SpeechBrain ECAPA-TDNN model package (Apache-2.0 License)."""

from app.models.ecapa.loader import (
    REQUIRED_ECAPA_FILES,
    EcapaLoadError,
    load_ecapa_model,
)

__all__ = [
    "REQUIRED_ECAPA_FILES",
    "EcapaLoadError",
    "load_ecapa_model",
]
