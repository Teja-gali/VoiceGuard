"""Phase 14 cloud deployment configuration, CORS parsing, Vercel & weight manifest tests."""

from __future__ import annotations

import json
from pathlib import Path

from scripts.fetch_weights import BACKEND_ROOT, WEIGHT_SPECS, ensure_all_weights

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


def test_vercel_config_and_stdlib_weight_verifier():
    vercel_cfg = json.loads((Path(BACKEND_ROOT) / "vercel.json").read_text(encoding="utf-8"))
    assert vercel_cfg["buildCommand"] == "python3 scripts/fetch_weights.py"
    fn_cfg = vercel_cfg["functions"]["app/main.py"]
    assert fn_cfg["includeFiles"] == "app/models/**"
    assert fn_cfg["maxDuration"] == 60
    assert (Path(BACKEND_ROOT) / ".python-version").read_text(encoding="utf-8").strip() == "3.12"
    verified = ensure_all_weights(Path(BACKEND_ROOT))
    assert len(verified) == 5
    assert all(p.is_file() for p in verified.values())


def test_serverless_auto_fetch_flag_follows_vercel_env(monkeypatch):
    monkeypatch.delenv("VERCEL", raising=False)
    assert Settings(AUTO_FETCH_MISSING_WEIGHTS=False).should_auto_fetch_weights() is False
    monkeypatch.setenv("VERCEL", "1")
    assert Settings(AUTO_FETCH_MISSING_WEIGHTS=False).should_auto_fetch_weights() is True
