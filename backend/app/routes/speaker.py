"""REST API routes for ECAPA-TDNN speaker verification."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status

from app.auth import AuthenticatedUser, get_optional_current_user
from app.auth.guest_trial import GuestQuotaError, resolve_guest_identity
from app.auth.receipts import sign_analysis_receipt
from app.config import settings
from app.models.ecapa import EcapaLoadError
from app.schemas.speaker import SpeakerVerifyResponse
from app.services.guest_quota_service import (
    build_guest_error_response,
    commit_guest_slot,
    release_guest_slot,
    reserve_guest_slot,
)
from app.services.inference_guard import run_bounded_cpu_inference
from app.services.speaker_service import SpeakerService, SpeakerVerificationError
from app.utils.audio import AudioValidationError, TARGET_SAMPLE_RATE, UploadAudioFormat

router = APIRouter(
    prefix="/api/speaker",
    tags=["speaker"],
)


def _get_speaker_service(request: Request) -> SpeakerService:
    from app.main import ensure_serverless_models_loaded

    ensure_serverless_models_loaded(request.app)
    service: SpeakerService | None = getattr(request.app.state, "speaker_service", None)
    if service is None or not service.is_loaded:
        detail = getattr(service, "load_error", None) or "ECAPA-TDNN speaker verification model is unavailable."
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=detail,
        )
    return service


async def _read_checked_upload(upload: UploadFile, label: str) -> bytes:
    """Read an uploaded audio file and validate non-empty / max-size constraints."""
    try:
        data = await upload.read()
    finally:
        await upload.close()

    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"{label}: Uploaded audio file is empty.",
        )
    if len(data) > settings.MAX_AUDIO_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=(
                f"{label}: Uploaded file exceeds maximum allowed size of "
                f"{settings.MAX_AUDIO_UPLOAD_BYTES} bytes."
            ),
        )
    return data


@router.post(
    "/verify",
    response_model=SpeakerVerifyResponse,
    summary="Compare two voice samples for speaker verification (ECAPA-TDNN)",
    description=(
        "Preprocesses two audio uploads (WAV, WebM/Opus, MP3, OGG, M4A, FLAC, or raw "
        "16-bit LE PCM) to 16 kHz mono without AASIST window padding, evaluates signal quality, "
        "extracts 192-dim ECAPA-TDNN speaker embeddings on CPU, and evaluates cosine similarity."
    ),
)
async def verify_speaker_audio(
    request: Request,
    response: Response,
    file1: UploadFile = File(..., description="Reference audio file."),
    file2: UploadFile = File(..., description="Test/comparison audio file."),
    audio1_format: UploadAudioFormat = Query(default="auto"),
    audio2_format: UploadAudioFormat = Query(default="auto"),
    sample_rate1: int = Query(default=TARGET_SAMPLE_RATE, ge=1, le=384000),
    channels1: int = Query(default=1, ge=1, le=16),
    sample_rate2: int = Query(default=TARGET_SAMPLE_RATE, ge=1, le=384000),
    channels2: int = Query(default=1, ge=1, le=16),
    current_user: AuthenticatedUser | None = Depends(get_optional_current_user),
) -> SpeakerVerifyResponse:
    """Compare two speech recordings and return cosine similarity, quality warnings, and decision."""
    service = _get_speaker_service(request)

    audio1_bytes = await _read_checked_upload(file1, "Audio 1")
    audio2_bytes = await _read_checked_upload(file2, "Audio 2")

    guest_identity = None
    guest_slot_reserved = False
    if current_user is None:
        guest_identity = resolve_guest_identity(request, mint_if_missing=True)
        try:
            await reserve_guest_slot(request, guest_identity, "speaker_verification")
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
            service.verify_speakers,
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
    except EcapaLoadError as exc:
        if guest_slot_reserved and guest_identity is not None:
            await release_guest_slot(request, guest_identity)
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except SpeakerVerificationError as exc:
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
            request, guest_identity, response, "speaker_verification"
        )
    else:
        result["guest_quota"] = None
        result["receipt_token"] = sign_analysis_receipt(
            "speaker_verification", result, user_id=str(current_user.id)
        )
    return SpeakerVerifyResponse(**result)
