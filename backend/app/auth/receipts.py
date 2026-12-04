"""Cryptographic server-signed receipts for backend-generated AI predictions.

Ensures `POST /api/history` only saves genuine analysis payloads produced by
VoiceGuard's backend endpoints and prevents clients from forging scores or user IDs.
"""

from __future__ import annotations

import secrets
import time
import uuid
from typing import Any, Literal

from jose import JWTError, jwt

from app.config import settings
from app.database.repositories.analysis_history import sanitize_jsonb_payload

# Use configured SECRET_KEY when customized; otherwise keep an isolated per-process CSPRNG key.
_EPHEMERAL_FALLBACK_KEY = secrets.token_urlsafe(32)
_RECEIPT_ISSUER = "voiceguard-receipt"
_RECEIPT_TTL_SEC = 86400  # 24 hours


def _get_signing_key() -> str:
    configured = (settings.SECRET_KEY or "").strip()
    if configured and configured not in {"change-this-in-production", "your-secret-key-change-me"}:
        return configured
    return _EPHEMERAL_FALLBACK_KEY


def _extract_summary_fields(
    analysis_type: Literal["detection", "speaker_verification", "combined"],
    result_payload: dict[str, Any],
) -> dict[str, Any]:
    if analysis_type == "detection":
        raw_score = float(result_payload["raw_score"])
        spoof_logit = float(result_payload["spoof_logit"])
        logit_margin = float(result_payload["logit_margin"])
        result_label = str(result_payload["result"])
        risk_assessment = "high" if result_label == "spoof" else "low"
        meta = dict(result_payload.get("audio_metadata") or {})
        model = dict(result_payload.get("model") or {})
        return {
            "analysis_type": "detection",
            "analysis_category": "quick_analysis",
            "analysis_result": result_label,
            "risk_assessment": risk_assessment,
            "audio_metadata": meta,
            "raw_scores": {
                "raw_score": raw_score,
                "spoof_logit": spoof_logit,
                "logit_margin": logit_margin,
            },
            "model_versions": {
                "aasist": model,
                "pipeline_version": model.get("pipeline_version", settings.ANALYSIS_PIPELINE_VERSION),
                "analysis_mode": result_payload.get("analysis_mode", "first_window"),
                "aggregation_method": result_payload.get("aggregation_method", "first_window"),
            },
            "processing_time_ms": float(result_payload["processing_time_ms"]),
            "detailed_result": {
                "score_interpretation": result_payload.get("score_interpretation"),
                "limitations": result_payload.get("limitations"),
                "rule_based_risk": result_payload.get("rule_based_risk"),
                "risk_basis": (
                    (result_payload.get("rule_based_risk") or {}).get("basis")
                    or "Rule-based label derived from AASIST uncalibrated prediction ('spoof' -> high, 'genuine' -> low)."
                ),
                "analysis_mode": result_payload.get("analysis_mode", "first_window"),
                "aggregation_method": result_payload.get("aggregation_method", "first_window"),
                "window_count": result_payload.get("window_count", 1),
                "analyzed_duration_sec": result_payload.get("analyzed_duration_sec"),
                "coverage_ratio": result_payload.get("coverage_ratio"),
                "window_scores": list(result_payload.get("window_scores") or [])[:32],
                "is_inconclusive": bool(result_payload.get("is_inconclusive", False)),
                "audio_quality": result_payload.get("audio_quality"),
                "why_this_result": result_payload.get("why_this_result"),
            },
        }

    if analysis_type == "speaker_verification":
        cos_sim = float(result_payload["cosine_similarity"])
        threshold = float(result_payload["threshold"])
        result_label = str(result_payload["result"])
        ecapa_model = dict(result_payload.get("model") or {})
        return {
            "analysis_type": "speaker_verification",
            "analysis_category": "audio_comparison",
            "analysis_result": result_label,
            "risk_assessment": None,
            "audio_metadata": {
                "audio1": dict(result_payload.get("audio1_metadata") or {}),
                "audio2": dict(result_payload.get("audio2_metadata") or {}),
            },
            "raw_scores": {
                "cosine_similarity": cos_sim,
                "threshold": threshold,
                "verified": bool(result_payload["verified"]),
                "embedding_dimension": int(result_payload.get("embedding_dimension", 192)),
            },
            "model_versions": {
                "ecapa": ecapa_model,
                "pipeline_version": ecapa_model.get("pipeline_version", settings.ANALYSIS_PIPELINE_VERSION),
            },
            "processing_time_ms": float(result_payload["processing_time_ms"]),
            "detailed_result": {
                "score_interpretation": result_payload.get("score_interpretation"),
                "limitations": result_payload.get("limitations"),
                "reliability_status": result_payload.get("reliability_status", "reliable"),
                "is_inconclusive": bool(result_payload.get("is_inconclusive", False)),
                "quality_warnings": result_payload.get("quality_warnings"),
                "audio1_quality": result_payload.get("audio1_quality"),
                "audio2_quality": result_payload.get("audio2_quality"),
                "why_this_result": result_payload.get("why_this_result"),
            },
        }

    # Combined AASIST + ECAPA
    ref_auth = dict(result_payload.get("reference_authenticity") or {})
    susp_auth = dict(result_payload.get("suspected_authenticity") or {})
    spk = dict(result_payload.get("speaker_verification") or {})
    timings = dict(result_payload.get("processing_times_ms") or {})
    return {
        "analysis_type": "combined",
        "analysis_category": "combined_analysis",
        "analysis_result": str(result_payload["assessment_code"]),
        "risk_assessment": str(result_payload["risk_level"]),
        "audio_metadata": {
            "audio1": dict(result_payload.get("audio1_metadata") or {}),
            "audio2": dict(result_payload.get("audio2_metadata") or {}),
        },
        "raw_scores": {
            "reference_raw_score": ref_auth.get("raw_score"),
            "reference_spoof_logit": ref_auth.get("spoof_logit"),
            "suspected_raw_score": susp_auth.get("raw_score"),
            "suspected_spoof_logit": susp_auth.get("spoof_logit"),
            "cosine_similarity": spk.get("cosine_similarity"),
            "threshold": spk.get("threshold"),
        },
        "model_versions": dict(result_payload.get("models") or {}),
        "processing_time_ms": float(timings.get("total_ms", 0.0)),
        "detailed_result": {
            "reference_authenticity": ref_auth,
            "suspected_authenticity": susp_auth,
            "speaker_verification": spk,
            "reference_reliable": bool(result_payload.get("reference_reliable", True)),
            "reference_reliability_warning": result_payload.get("reference_reliability_warning"),
            "identity_conclusion_trusted": bool(
                result_payload.get("identity_conclusion_trusted", True)
            ),
            "is_inconclusive": bool(result_payload.get("is_inconclusive", False)),
            "reliability_status": result_payload.get("reliability_status", "reliable"),
            "quality_warnings": result_payload.get("quality_warnings"),
            "audio1_quality": result_payload.get("audio1_quality"),
            "audio2_quality": result_payload.get("audio2_quality"),
            "combined_assessment": result_payload.get("combined_assessment"),
            "explanation": result_payload.get("explanation"),
            "why_this_result": result_payload.get("why_this_result"),
            "assessment_basis": result_payload.get("assessment_basis"),
            "processing_times_ms": timings,
            "limitations": result_payload.get("limitations"),
        },
    }


def sign_analysis_receipt(
    analysis_type: Literal["detection", "speaker_verification", "combined"],
    result_payload: dict[str, Any],
    *,
    user_id: str | None = None,
) -> str:
    """Create a tamper-evident signed receipt token from a genuine backend inference output."""
    now = int(time.time())
    extracted = sanitize_jsonb_payload(_extract_summary_fields(analysis_type, result_payload))
    claims: dict[str, Any] = {
        "iss": _RECEIPT_ISSUER,
        "jti": str(uuid.uuid4()),
        "iat": now,
        "exp": now + _RECEIPT_TTL_SEC,
        "analyzed_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now)),
        "payload": extracted,
    }
    if user_id:
        claims["sub"] = str(user_id)
    return jwt.encode(claims, _get_signing_key(), algorithm="HS256")


def verify_analysis_receipt(
    receipt_token: str,
    *,
    expected_user_id: str | None = None,
) -> dict[str, Any]:
    """Verify receipt HMAC signature and return the authentic server-signed analysis data."""
    clean = (receipt_token or "").strip()
    if not clean:
        raise ValueError("Missing backend analysis receipt token.")

    try:
        decoded = jwt.decode(
            clean,
            _get_signing_key(),
            algorithms=["HS256"],
            issuer=_RECEIPT_ISSUER,
            options={
                "verify_signature": True,
                "verify_iss": True,
                "verify_exp": True,
                "require_exp": True,
            },
        )
    except JWTError as exc:
        raise ValueError("Invalid, expired, or tampered analysis receipt token.") from exc

    receipt_sub = decoded.get("sub")
    if expected_user_id and receipt_sub and str(receipt_sub) != str(expected_user_id):
        raise ValueError("Analysis receipt belongs to a different authenticated user.")

    payload = decoded.get("payload")
    if not isinstance(payload, dict) or "analysis_type" not in payload or "analysis_result" not in payload:
        raise ValueError("Malformed analysis receipt payload.")

    payload["analyzed_at_utc"] = decoded.get("analyzed_at_utc")
    payload["receipt_id"] = decoded.get("jti")
    return payload
