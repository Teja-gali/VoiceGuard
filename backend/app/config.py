"""Application configuration.

Reads settings from environment variables via pydantic-settings.
Everything that must be configured differently per environment (DB, secrets,
model paths) lives here so nothing secret or environment-specific is hard-coded.
"""

import os
from pathlib import Path
from typing import Literal
from urllib.parse import parse_qsl, quote, unquote, urlencode, urlparse, urlunparse

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parents[1]


def _encode_unencoded_userinfo(url: str) -> str:
    """Safely percent-encode passwords containing raw '@' or reserved characters."""
    if "://" not in url:
        return url
    scheme, rest = url.split("://", 1)
    # Split authority from path/query
    sep_idx = len(rest)
    for ch in ("/", "?", "#"):
        idx = rest.find(ch)
        if idx != -1 and idx < sep_idx:
            sep_idx = idx
    authority, suffix = rest[:sep_idx], rest[sep_idx:]
    if "@" not in authority:
        return url
    userinfo, hostport = authority.rsplit("@", 1)
    if ":" in userinfo:
        username, password = userinfo.split(":", 1)
        encoded_user = quote(unquote(username), safe="")
        encoded_pass = quote(unquote(password), safe="")
        userinfo = f"{encoded_user}:{encoded_pass}"
    else:
        userinfo = quote(unquote(userinfo), safe="")
    return f"{scheme}://{userinfo}@{hostport}{suffix}"


def normalize_sqlalchemy_database_url(raw_url: str) -> str:
    """Normalize a PostgreSQL DSN for SQLAlchemy + Psycopg 3 with Supabase SSL."""
    url = (raw_url or "").strip()
    if not url:
        return ""

    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://") :]

    url = _encode_unencoded_userinfo(url)
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme.startswith("postgresql") and (
        host.endswith(".supabase.co") or host.endswith(".supabase.com")
    ):
        query_items = dict(parse_qsl(parsed.query, keep_blank_values=True))
        if "sslmode" not in query_items:
            query_items["sslmode"] = "require"
            parsed = parsed._replace(query=urlencode(query_items))
            url = urlunparse(parsed)

    return url


class Settings(BaseSettings):
    """Typed application settings loaded from environment / .env."""

    # --- Application ---
    APP_NAME: str = "VoiceGuard Backend"
    APP_VERSION: str = "1.0.0"
    APP_ENV: str = "development"
    DEBUG: bool = True

    # --- Server & CORS ---
    HOST: str = "127.0.0.1"
    PORT: int = 8000
    CORS_ORIGINS: str = ""
    CORS_ORIGIN_REGEX: str = ""
    ALLOW_LOCAL_CORS: bool = True

    # --- Supabase & PostgreSQL ---
    SUPABASE_URL: str = ""
    SUPABASE_PUBLISHABLE_KEY: str = ""
    SUPABASE_JWT_AUDIENCE: str = "authenticated"
    SUPABASE_JWKS_CACHE_TTL_SEC: int = 3600
    DATABASE_URL: str = ""
    DB_POOL_SIZE: int = 3
    DB_MAX_OVERFLOW: int = 2
    DB_POOL_TIMEOUT: int = 10
    DB_POOL_RECYCLE: int = 1800
    DB_CONNECT_TIMEOUT: int = 10
    DB_REQUIRED: bool = False

    # --- Auth (Phase 10) ---
    SECRET_KEY: str = "change-this-in-production"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60

    # --- Anonymous Guest Free Trial ---
    GUEST_TRIAL_MAX_ANALYSES: int = 2
    GUEST_TRIAL_IP_DAILY_CAP: int = 10
    GUEST_TRIAL_LOCK_TTL_SEC: int = 150
    GUEST_TOKEN_SECRET: str = ""

    # --- AASIST Deepfake Detection ---
    AASIST_MODEL_NAME: str = "AASIST"
    AASIST_MODEL_VERSION: str = "ASVspoof2019-LA (clovaai/aasist)"
    AASIST_CHECKPOINT_REV: str = "8c49a694d5fe22e1a4efda13f62c17086ff2e6d4"
    AASIST_CHECKPOINT_PATH: str = "app/models/aasist/AASIST.pth"
    AASIST_CHECKPOINT_SHA256: str = "51d2d9cf0738172f61e2a384ec50a54a55363240f67c971ed55a92435bc1a1c0"
    AASIST_VERIFY_CHECKSUM: bool = True
    AASIST_DEVICE: str = "cpu"
    MAX_AUDIO_UPLOAD_BYTES: int = 15 * 1024 * 1024

    # --- ECAPA-TDNN Speaker Verification ---
    ECAPA_MODEL_NAME: str = "ECAPA-TDNN"
    ECAPA_MODEL_VERSION: str = "speechbrain/spkrec-ecapa-voxceleb (VoxCeleb1+2)"
    ECAPA_CHECKPOINT_REV: str = "0f99f2d0ebe89ac095bcc5903c4dd8f72b367286"
    ECAPA_MODEL_DIR: str = "app/models/ecapa"
    ECAPA_EMBEDDING_SHA256: str = "0575cb64845e6b9a10db9bcb74d5ac32b326b8dc90352671d345e2ee3d0126a2"
    ECAPA_CLASSIFIER_SHA256: str = "fd9e3634fe68bd0a427c95e354c0c677374f62b3f434e45b78599950d860d535"
    ECAPA_VERIFY_CHECKSUM: bool = True
    ECAPA_DEVICE: str = "cpu"
    ECAPA_SIMILARITY_THRESHOLD: float = 0.25
    ECAPA_MIN_DURATION_SEC: float = 0.5
    ECAPA_MIN_RMS_ENERGY: float = 1e-4
    AUTO_FETCH_MISSING_WEIGHTS: bool = False

    # --- Phase 12 Accuracy, Multi-Window & CPU Resource Protection ---
    ANALYSIS_PIPELINE_VERSION: str = "phase12-v1"
    AASIST_DEFAULT_MODE: Literal["first_window", "full_recording"] = "first_window"
    AASIST_MAX_WINDOWS: int = 32
    AASIST_MARGIN_INCONCLUSIVE_BAND: float = 0.75
    ECAPA_MARGIN_INCONCLUSIVE_BAND: float = 0.04
    INFERENCE_MAX_CONCURRENCY: int = 1
    INFERENCE_QUEUE_TIMEOUT_SEC: float = 10.0
    INFERENCE_TIMEOUT_SEC: float = 60.0

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    def get_sqlalchemy_database_url(self) -> str:
        """Return the normalized SQLAlchemy PostgreSQL DSN."""
        return normalize_sqlalchemy_database_url(self.DATABASE_URL)

    def get_supabase_issuer(self) -> str:
        """Return the expected Supabase Auth JWT issuer URL."""
        base = (self.SUPABASE_URL or "").strip().rstrip("/")
        return f"{base}/auth/v1" if base else ""

    def get_supabase_jwks_url(self) -> str:
        """Return the official Supabase Auth JWKS URL."""
        issuer = self.get_supabase_issuer()
        return f"{issuer}/.well-known/jwks.json" if issuer else ""

    def get_cors_origins(self) -> list[str]:
        """Return deduplicated allowed CORS origins parsed from CORS_ORIGINS."""
        origins: list[str] = []
        if self.ALLOW_LOCAL_CORS:
            origins.extend(
                [
                    "http://localhost:5173",
                    "http://127.0.0.1:5173",
                    "http://localhost:3000",
                    "http://127.0.0.1:3000",
                ]
            )
        for item in (self.CORS_ORIGINS or "").split(","):
            clean = item.strip().rstrip("/")
            if clean and clean not in origins:
                origins.append(clean)
        return origins

    def should_auto_fetch_weights(self) -> bool:
        """Allow cold-start /tmp fallback weight download on serverless runtimes when missing."""
        return bool(self.AUTO_FETCH_MISSING_WEIGHTS or os.environ.get("VERCEL") == "1")


settings = Settings()
