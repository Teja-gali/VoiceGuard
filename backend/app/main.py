"""VoiceGuard — AI-Based Voice Deepfake Detection & Speaker Verification.

FastAPI application entry point.
"""

from contextlib import asynccontextmanager
import asyncio
import logging

from fastapi import FastAPI
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware

from app.auth import SupabaseJWTVerifier
from app.config import settings
from app.database.connection import DatabaseError, DatabaseManager
from app.models.aasist import ModelLoadError
from app.models.ecapa import EcapaLoadError
from app.routes.combined import router as combined_router
from app.routes.detection import router as detection_router
from app.routes.health import router as health_router
from app.routes.history import router as history_router
from app.routes.profiles import router as profiles_router
from app.routes.speaker import router as speaker_router
from app.routes.workspace import router as workspace_router
from app.services.combined_service import CombinedService
from app.services.deepfake_service import DeepfakeService
from app.services.speaker_service import SpeakerService

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize ML model singletons and PostgreSQL pool on startup; clean up on shutdown."""
    deepfake_service = DeepfakeService()
    speaker_service = SpeakerService()
    db_manager = DatabaseManager()
    jwt_verifier = SupabaseJWTVerifier()

    app.state.deepfake_service = deepfake_service
    app.state.speaker_service = speaker_service
    app.state.combined_service = CombinedService(deepfake_service, speaker_service)
    app.state.db_manager = db_manager
    app.state.jwt_verifier = jwt_verifier
    app.state.inference_semaphore = asyncio.Semaphore(max(1, int(settings.INFERENCE_MAX_CONCURRENCY)))

    try:
        deepfake_service.load()
        logger.info("AASIST model loaded on device=%s", deepfake_service.device)
    except ModelLoadError as exc:
        # Keep app metadata/health reachable while /api/detection/analyze reports 503.
        logger.error("Failed to load AASIST model at startup: %s", exc)

    try:
        speaker_service.load()
        logger.info("ECAPA-TDNN model loaded on device=%s", speaker_service.device)
    except EcapaLoadError as exc:
        # Keep app metadata/health reachable while /api/speaker/verify reports 503.
        logger.error("Failed to load ECAPA-TDNN model at startup: %s", exc)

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
    )

    # --- Routes ---
    app.include_router(health_router)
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
