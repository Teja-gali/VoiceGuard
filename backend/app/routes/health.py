"""Health check routes (app availability + PostgreSQL connectivity)."""

import platform

from fastapi import APIRouter, Request, status
from fastapi.responses import JSONResponse

from app.config import settings
from app.schemas.database import DatabaseHealthSchema

router = APIRouter(
    prefix="/api",
    tags=["health"],
)


@router.get("/health", summary="Health check", description="Returns service health status.")
async def health_check(request: Request) -> dict:
    """Service health check returning AI readiness and non-blocking DB status."""
    from app.main import ensure_serverless_models_loaded

    ensure_serverless_models_loaded(request.app)

    db_manager = getattr(request.app.state, "db_manager", None)
    db_status = {"configured": False, "status": "unconfigured"}
    if db_manager is not None:
        health = await db_manager.check_health_async(verify_tables=False)
        db_status = {
            "configured": health["configured"],
            "status": health["status"],
        }

    deepfake_service = getattr(request.app.state, "deepfake_service", None)
    speaker_service = getattr(request.app.state, "speaker_service", None)
    aasist_ready = bool(getattr(deepfake_service, "is_loaded", False))
    ecapa_ready = bool(getattr(speaker_service, "is_loaded", False))
    device = str(getattr(deepfake_service, "device", None) or "cpu").upper()

    aasist_err = None if aasist_ready else getattr(deepfake_service, "load_error", None)
    ecapa_err = None if ecapa_ready else getattr(speaker_service, "load_error", None)

    models_payload: dict = {
        "aasist_loaded": aasist_ready,
        "ecapa_loaded": ecapa_ready,
        "device": device,
        "ready": aasist_ready and ecapa_ready,
        "python_version": platform.python_version(),
    }
    if aasist_err:
        models_payload["aasist_error"] = str(aasist_err)[:240]
    if ecapa_err:
        models_payload["ecapa_error"] = str(ecapa_err)[:240]

    return {
        "status": "ok",
        "service": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "database": db_status,
        "models": models_payload,
    }


@router.get(
    "/health/db",
    response_model=DatabaseHealthSchema,
    summary="Database health check",
    description="Checks Supabase PostgreSQL connectivity and schema readiness without exposing credentials.",
)
async def database_health_check(request: Request):
    """Verify PostgreSQL connectivity via threadpool; returns 503 if configured DB is down."""
    db_manager = getattr(request.app.state, "db_manager", None)
    if db_manager is None:
        payload = DatabaseHealthSchema(
            configured=False,
            status="unconfigured",
            error="DatabaseManager not initialized.",
        )
        return JSONResponse(status_code=status.HTTP_200_OK, content=payload.model_dump())

    health = await db_manager.check_health_async(verify_tables=True)
    payload = DatabaseHealthSchema(**health)
    http_status = (
        status.HTTP_503_SERVICE_UNAVAILABLE
        if health["status"] == "unavailable"
        else status.HTTP_200_OK
    )
    return JSONResponse(status_code=http_status, content=payload.model_dump())
