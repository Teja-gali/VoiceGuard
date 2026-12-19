"""REST API route for combined AASIST + ECAPA-TDNN voice analysis."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status

from app.auth import AuthenticatedUser, get_optional_current_user
from app.auth.guest_trial import GuestQuotaError, resolve_guest_identity
from app.auth.receipts import sign_analysis_receipt
from app.config import settings
from app.models.aasist import ModelLoadError
from app.models.ecapa import EcapaLoadError
from app.routes.speaker import _read_checked_upload
from app.schemas.combined import CombinedAnalysisResponse
from app.services.combined_service import CombinedService
from app.services.deepfake_service import DeepfakeInferenceError
from app.services.guest_quota_service import (
    build_guest_error_response,
    commit_guest_slot,
    release_guest_slot,
    reserve_guest_slot,
)
from app.services.inference_guard import run_bounded_cpu_inference
from app.services.speaker_service import SpeakerVerificationError
from app.utils.audio import AudioValidationError, TARGET_SAMPLE_RATE, UploadAudioFormat

router = APIRouter(
    prefix="/api/analysis",
    tags=["combined"],
)


def _get_combined_service(request: Request) -> CombinedService:
    from app.main import ensure_serverless_models_loaded

    ensure_serverless_models_loaded(request.app)
    service: CombinedService | None = getattr(request.app.state, "combined_service", None)
    if service is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Combined analysis service is unavailable.",
        )
    if not service.deepfake_service.is_loaded:
        detail = service.deepfake_service.load_error or "AASIST deepfake detection model is unavailable."
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=detail)
    if not service.speaker_service.is_loaded:
        detail = service.speaker_service.load_error or "ECAPA-TDNN speaker verification model is unavailable."
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=detail)
    return service


@router.post(
    "/combined",
    response_model=CombinedAnalysisResponse,
    summary="Combined AASIST deepfake detection and ECAPA-TDNN speaker verification",
    description=(
        "Preprocesses reference (file1) and suspected (file2) audio once each, evaluates signal quality, "
        "runs AASIST authenticity detection on both recordings and ECAPA-TDNN speaker verification "
        "sequentially on CPU, and returns model predictions alongside a rule-based combined assessment."
    ),
)
async def analyze_combined_voices(
    request: Request,
    response: Response,
    file1: UploadFile = File(..., description="Reference voice audio file."),
    file2: UploadFile = File(..., description="Suspected voice audio file."),
    audio1_format: UploadAudioFormat = Query(default="auto"),
    audio2_format: UploadAudioFormat = Query(default="auto"),
    sample_rate1: int = Query(default=TARGET_SAMPLE_RATE, ge=1, le=384000),
    channels1: int = Query(default=1, ge=1, le=16),
    sample_rate2: int = Query(default=TARGET_SAMPLE_RATE, ge=1, le=384000),
    channels2: int = Query(default=1, ge=1, le=16),
    analysis_mode: Literal["first_window", "full_recording"] = Query(
        default=settings.AASIST_DEFAULT_MODE,
        description="AASIST analysis mode: 'first_window' (default) or 'full_recording'.",
    ),
    current_user: AuthenticatedUser | None = Depends(get_optional_current_user),
) -> CombinedAnalysisResponse:
    """Run unified AASIST + ECAPA-TDNN CPU analysis on reference and suspected recordings."""
    service = _get_combined_service(request)

    audio1_bytes = await _read_checked_upload(file1, "Reference Audio")
    audio2_bytes = await _read_checked_upload(file2, "Suspected Audio")

    guest_identity = None
    guest_slot_reserved = False
    if current_user is None:
        guest_identity = resolve_guest_identity(request, mint_if_missing=True)
        try:
            await reserve_guest_slot(request, guest_identity, "combined")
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
            service.analyze_combined,
            audio1_bytes,
            audio2_bytes,
            filename1=file1.filename,
            filename2=file2.filename,
            audio1_format=audio1_format,
            audio2_format=audio2_format,
            sample_rate1=sample_rate1,
            channels1=channels1,
            sample_rate2=sample_rate2,
            channels2=channels2,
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
    except (ModelLoadError, EcapaLoadError) as exc:
        if guest_slot_reserved and guest_identity is not None:
            await release_guest_slot(request, guest_identity)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except (DeepfakeInferenceError, SpeakerVerificationError) as exc:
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
            request, guest_identity, response, "combined"
        )
    else:
        result["guest_quota"] = None
        result["receipt_token"] = sign_analysis_receipt(
            "combined", result, user_id=str(current_user.id)
        )
    return CombinedAnalysisResponse(**result)
