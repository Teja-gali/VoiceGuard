"""VoiceGuard — AI-Based Voice Deepfake Detection & Speaker Verification.

FastAPI application entry point.
"""

from contextlib import asynccontextmanager
import asyncio
import logging
import os
from pathlib import Path
import shutil
import tempfile
import threading

# Configure writable cache directories before importing torch/speechbrain on read-only serverless hosts.
_TMP_CACHE_ROOT = Path(tempfile.gettempdir())
os.environ.setdefault("HF_HOME", str(_TMP_CACHE_ROOT / "voiceguard_hf_cache"))
os.environ.setdefault("TORCH_HOME", str(_TMP_CACHE_ROOT / "voiceguard_torch_cache"))
os.environ.setdefault("MPLCONFIGDIR", str(_TMP_CACHE_ROOT / "voiceguard_mpl_cache"))

from fastapi import FastAPI
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware

from app.auth import SupabaseJWTVerifier
from app.config import BACKEND_ROOT, settings
from app.database.connection import DatabaseError, DatabaseManager
from app.models.aasist import ModelLoadError
from app.models.ecapa import EcapaLoadError
from app.routes.combined import router as combined_router
from app.routes.detection import router as detection_router
from app.routes.guest import router as guest_router
from app.routes.health import router as health_router
from app.routes.history import router as history_router
from app.routes.profiles import router as profiles_router
from app.routes.speaker import router as speaker_router
from app.routes.workspace import router as workspace_router
from app.services.combined_service import CombinedService
from app.services.deepfake_service import DeepfakeService
from app.services.speaker_service import SpeakerService

logger = logging.getLogger(__name__)
_MODEL_INIT_LOCK = threading.Lock()


def _prepare_runtime_weight_fallback() -> Path:
    """Download SHA-256 verified model weights into a writable runtime directory if missing."""
    from scripts.fetch_weights import ensure_all_weights

    # Prefer project directory if writable; otherwise use /tmp on read-only serverless hosts (/var/task).
    target_root = BACKEND_ROOT if os.access(BACKEND_ROOT, os.W_OK) else (_TMP_CACHE_ROOT / "voiceguard_models")
    ecapa_src = BACKEND_ROOT / "app" / "models" / "ecapa"
    ecapa_dst = target_root / "app" / "models" / "ecapa"
    ecapa_dst.mkdir(parents=True, exist_ok=True)
    for cfg_name in ("hyperparams.yaml", "config.json"):
        src_cfg = ecapa_src / cfg_name
        dst_cfg = ecapa_dst / cfg_name
        if src_cfg.is_file() and not dst_cfg.is_file():
            shutil.copy2(src_cfg, dst_cfg)
    ensure_all_weights(target_root)
    return target_root


def initialize_ai_models(
    deepfake_service: DeepfakeService,
    speaker_service: SpeakerService,
) -> None:
    """Thread-safe model initialization supporting bundled weights and serverless cold-start fallback."""
    with _MODEL_INIT_LOCK:
        fallback_root: Path | None = None

        if not deepfake_service.is_loaded:
            try:
                deepfake_service.load()
                logger.info("AASIST model loaded on device=%s", deepfake_service.device)
            except ModelLoadError as exc:
                logger.error("Failed to load AASIST model at startup: %s", exc)
                if settings.should_auto_fetch_weights():
                    try:
                        fallback_root = _prepare_runtime_weight_fallback()
                        deepfake_service.checkpoint_path = str(
                            fallback_root / "app" / "models" / "aasist" / "AASIST.pth"
                        )
                        deepfake_service.load()
                        logger.info("AASIST model loaded via fallback weights on device=%s", deepfake_service.device)
                    except Exception as fb_exc:
                        logger.error("AASIST fallback initialization failed: %s", fb_exc)

        if not speaker_service.is_loaded:
            try:
                speaker_service.load()
                logger.info("ECAPA-TDNN model loaded on device=%s", speaker_service.device)
            except EcapaLoadError as exc:
                logger.error("Failed to load ECAPA-TDNN model at startup: %s", exc)
                if settings.should_auto_fetch_weights():
                    try:
                        if fallback_root is None:
                            fallback_root = _prepare_runtime_weight_fallback()
                        speaker_service.model_dir = str(fallback_root / "app" / "models" / "ecapa")
                        speaker_service.load()
                        logger.info(
                            "ECAPA-TDNN model loaded via fallback weights on device=%s",
                            speaker_service.device,
                        )
                    except Exception as fb_exc:
                        logger.error("ECAPA-TDNN fallback initialization failed: %s", fb_exc)


def ensure_serverless_models_loaded(app: FastAPI) -> None:
    """Initialize models once lazily if a serverless host bypassed ASGI lifespan startup."""
    if getattr(app.state, "models_init_attempted", False):
        return
    if not settings.should_auto_fetch_weights():
        return
    with _MODEL_INIT_LOCK:
        if getattr(app.state, "models_init_attempted", False):
            return
        if not hasattr(app.state, "deepfake_service"):
            app.state.deepfake_service = DeepfakeService()
        if not hasattr(app.state, "speaker_service"):
            app.state.speaker_service = SpeakerService()
        if not hasattr(app.state, "combined_service"):
            app.state.combined_service = CombinedService(
                app.state.deepfake_service, app.state.speaker_service
            )
        initialize_ai_models(app.state.deepfake_service, app.state.speaker_service)
        app.state.models_init_attempted = True


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize ML model singletons and PostgreSQL pool on startup; clean up on shutdown."""
    deepfake_service = getattr(app.state, "deepfake_service", None) or DeepfakeService()
    speaker_service = getattr(app.state, "speaker_service", None) or SpeakerService()
    db_manager = DatabaseManager()
    jwt_verifier = SupabaseJWTVerifier()

    app.state.deepfake_service = deepfake_service
    app.state.speaker_service = speaker_service
    app.state.combined_service = CombinedService(deepfake_service, speaker_service)
    app.state.db_manager = db_manager
    app.state.jwt_verifier = jwt_verifier
    app.state.inference_semaphore = asyncio.Semaphore(max(1, int(settings.INFERENCE_MAX_CONCURRENCY)))

    initialize_ai_models(deepfake_service, speaker_service)
    app.state.models_init_attempted = True

    db_status = await run_in_threadpool(db_manager.startup_check)
    if settings.DB_REQUIRED and db_status["status"] != "ok":
        raise DatabaseError(
            db_status.get("error") or "Required PostgreSQL connection unavailable at startup."
        )

    try:
        yield
    finally:
        await run_in_threadpool(db_manager.dispose)
        deepfake_service.unload()
        speaker_service.unload()


def create_app() -> FastAPI:
    app = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        description=(
            "VoiceGuard — AI-Based Voice Deepfake Detection and "
            "Speaker Verification System. Backend API for the React website "
            "and Android client."
        ),
        lifespan=lifespan,
    )

    # CORS: allow local development origins plus configured production frontends.
    cors_regex = (settings.CORS_ORIGIN_REGEX or "").strip() or None
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.get_cors_origins(),
        allow_origin_regex=cors_regex,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-VoiceGuard-Guest-Token", "X-Guest-Quota-Remaining"],
    )

    # --- Routes ---
    app.include_router(health_router)
    app.include_router(guest_router)
    app.include_router(detection_router)
    app.include_router(speaker_router)
    app.include_router(combined_router)
    app.include_router(profiles_router)
    app.include_router(history_router)
    app.include_router(workspace_router)

    @app.get("/", tags=["meta"])
    def root() -> dict:
        """Service metadata. Easy way to confirm the API is alive."""
        return {
            "name": settings.APP_NAME,
            "version": settings.APP_VERSION,
            "docs": "/docs",
            "health": "/api/health",
        }

    return app


app = create_app()
