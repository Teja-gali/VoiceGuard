"""REST API routes for AASIST audio deepfake detection."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status

from app.auth import AuthenticatedUser, get_optional_current_user
from app.auth.guest_trial import GuestQuotaError, resolve_guest_identity
from app.auth.receipts import sign_analysis_receipt
from app.config import settings
from app.models.aasist import ModelLoadError
from app.schemas.detection import DetectionAnalyzeResponse
from app.services.deepfake_service import DeepfakeInferenceError, DeepfakeService
from app.services.guest_quota_service import (
    build_guest_error_response,
    commit_guest_slot,
    release_guest_slot,
    reserve_guest_slot,
)
from app.services.inference_guard import run_bounded_cpu_inference
from app.utils.audio import AudioValidationError, TARGET_SAMPLE_RATE, UploadAudioFormat

router = APIRouter(
    prefix="/api/detection",
    tags=["detection"],
)


def _get_deepfake_service(request: Request) -> DeepfakeService:
    from app.main import ensure_serverless_models_loaded

    ensure_serverless_models_loaded(request.app)
    service: DeepfakeService | None = getattr(request.app.state, "deepfake_service", None)
    if service is None or not service.is_loaded:
        detail = getattr(service, "load_error", None) or "AASIST deepfake detection model is unavailable."
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=detail,
        )
    return service


@router.post(
    "/analyze",
    response_model=DetectionAnalyzeResponse,
    summary="Analyze audio file for voice spoofing (AASIST)",
    description=(
        "Validates, assesses signal quality, and preprocesses an uploaded audio file (WAV, browser WebM/Opus, "
        "MP3, OGG, M4A, FLAC, or raw 16-bit LE PCM when audio_format='pcm') to 16 kHz "
        "mono float32 and runs CPU inference with the official ASVspoof2019 LA pretrained AASIST model."
    ),
)
async def analyze_audio(
    request: Request,
    response: Response,
    file: UploadFile = File(..., description="Audio file to analyze."),
    audio_format: UploadAudioFormat = Query(
        default="auto",
        description=(
            "Input audio format: 'auto' (detects WAV, WebM/Opus, MP3, OGG, M4A, FLAC), "
            "or explicit format including raw Android 'pcm' (16-bit LE)."
        ),
    ),
    sample_rate: int = Query(
        default=TARGET_SAMPLE_RATE,
        ge=1,
        le=384000,
        description="Sample rate in Hz (used when audio_format='pcm').",
    ),
    channels: int = Query(
        default=1,
        ge=1,
        le=16,
        description="Channel count (used when audio_format='pcm').",
    ),
    analysis_mode: Literal["first_window", "full_recording"] = Query(
        default=settings.AASIST_DEFAULT_MODE,
        description=(
            "Window selection mode: 'first_window' (validated ~4.04s baseline) or "
            "'full_recording' (sequential non-overlapping scan with end-aligned tail)."
        ),
    ),
    current_user: AuthenticatedUser | None = Depends(get_optional_current_user),
) -> DetectionAnalyzeResponse:
    """Analyze an uploaded audio file and return raw AASIST score, quality checks, and metadata."""
    service = _get_deepfake_service(request)

    try:
        audio_bytes = await file.read()
    finally:
        await file.close()

    if not audio_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded audio file is empty.",
        )

    if len(audio_bytes) > settings.MAX_AUDIO_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=(
                f"Uploaded file exceeds maximum allowed size of "
                f"{settings.MAX_AUDIO_UPLOAD_BYTES} bytes."
            ),
        )

    guest_identity = None
    guest_slot_reserved = False
    if current_user is None:
        guest_identity = resolve_guest_identity(request, mint_if_missing=True)
        try:
            await reserve_guest_slot(request, guest_identity, "detection")
            guest_slot_reserved = True
        except GuestQuotaError as exc:
            return build_guest_error_response(
                request,
                guest_identity,
                status_code=exc.status_code,
                detail=exc.detail,
                code=exc.code,
                remaining=exc.remaining,
            )

    try:
        result = await run_bounded_cpu_inference(
            request,
            service.analyze_audio_bytes,
            audio_bytes,
            filename=file.filename,
            audio_format=audio_format,
            sample_rate=sample_rate,
            channels=channels,
            analysis_mode=analysis_mode,
        )
    except AudioValidationError as exc:
        if guest_slot_reserved and guest_identity is not None:
            await release_guest_slot(request, guest_identity)
            return build_guest_error_response(
                request,
                guest_identity,
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            )
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except ModelLoadError as exc:
        if guest_slot_reserved and guest_identity is not None:
            await release_guest_slot(request, guest_identity)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except DeepfakeInferenceError as exc:
        if guest_slot_reserved and guest_identity is not None:
            await release_guest_slot(request, guest_identity)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc
    except BaseException:
        if guest_slot_reserved and guest_identity is not None:
            await release_guest_slot(request, guest_identity)
        raise

    if current_user is None and guest_identity is not None:
        result["receipt_token"] = None
        result["guest_quota"] = await commit_guest_slot(
            request, guest_identity, response, "detection"
        )
    else:
        result["guest_quota"] = None
        result["receipt_token"] = sign_analysis_receipt(
            "detection", result, user_id=str(current_user.id)
        )
    return DetectionAnalyzeResponse(**result)
