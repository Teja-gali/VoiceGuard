"""Phase 14 cloud deployment configuration, CORS parsing, and weight manifest tests."""

from __future__ import annotations

from scripts.fetch_weights import WEIGHT_SPECS

from app.config import Settings, settings
from app.main import create_app


def test_production_cors_parsing_and_dedup():
    cfg = Settings(
        CORS_ORIGINS="https://voiceguard.pages.dev/, https://app.voiceguard.org , https://voiceguard.pages.dev",
        CORS_ORIGIN_REGEX=r"^https://[a-z0-9-]+\.voiceguard\.pages\.dev$",
        ALLOW_LOCAL_CORS=False,
    )
    origins = cfg.get_cors_origins()
    assert origins == ["https://voiceguard.pages.dev", "https://app.voiceguard.org"]


def test_app_boots_cleanly_with_production_cors_config():
    app = create_app()
    assert any(m.cls.__name__ == "CORSMiddleware" for m in app.user_middleware)


def test_fetch_weights_manifest_matches_config_checksums():
    by_rel = {item["rel_path"]: item for item in WEIGHT_SPECS}
    assert by_rel["app/models/aasist/AASIST.pth"]["sha256"] == settings.AASIST_CHECKPOINT_SHA256
    assert by_rel["app/models/ecapa/embedding_model.ckpt"]["sha256"] == settings.ECAPA_EMBEDDING_SHA256
    assert by_rel["app/models/ecapa/classifier.ckpt"]["sha256"] == settings.ECAPA_CLASSIFIER_SHA256
    assert len(by_rel) == 5
