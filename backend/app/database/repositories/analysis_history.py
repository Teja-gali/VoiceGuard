"""Repository helpers for `public.analysis_history`.

Security & storage optimization guarantees:
- Every query filters explicitly by `user_id` (required because server connections
  via Supabase Session Pooler may use a role with `BYPASSRLS`).
- Original audio payloads and biometric speaker embedding vectors are stripped
  before JSONB storage.
- Bounded visualization summaries (downsampled waveform peaks & small spectrogram
  heatmap grids) may be stored safely to reproduce PDF charts without keeping raw audio.
- Optional `dedup_hash` prevents duplicate rows per `(user_id, analysis_type, dedup_hash)`.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import asc, delete, desc, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.database.models import AnalysisHistory

_FORBIDDEN_JSON_KEYS = frozenset(
    {
        "audio_bytes",
        "raw_audio",
        "waveform_pcm",
        "pcm_bytes",
        "file_bytes",
        "embedding",
        "embeddings",
        "speaker_embedding",
        "embedding_vector",
        "password",
    }
)


def resolve_analysis_category(analysis_type: str) -> str:
    """Map low-level analysis_type onto simplified Phase 13D user categories."""
    norm = (analysis_type or "").strip().lower()
    if norm == "combined":
        return "combined_analysis"
    if norm == "speaker_verification":
        return "audio_comparison"
    return "quick_analysis"


def default_analysis_title(
    analysis_type: str, audio_metadata: dict[str, Any] | None = None
) -> str:
    """Build a clean readable default analysis title from filenames or type."""
    meta = audio_metadata or {}
    if meta.get("filename"):
        return str(meta["filename"])[:160]
    a1 = (meta.get("audio1") or {}).get("filename")
    a2 = (meta.get("audio2") or {}).get("filename")
    if a1 and a2:
        return f"{a2} vs {a1}"[:160]
    if a2 or a1:
        return str(a2 or a1)[:160]
    cat = resolve_analysis_category(analysis_type)
    if cat == "combined_analysis":
        return "Combined Audio Comparison"
    if cat == "audio_comparison":
        return "Audio Comparison"
    return "Quick Voice Analysis"


def sanitize_jsonb_payload(payload: Any) -> Any:
    """Recursively remove raw audio buffers or biometric embeddings from JSONB."""
    if isinstance(payload, dict):
        return {
            key: sanitize_jsonb_payload(value)
            for key, value in payload.items()
            if str(key).lower() not in _FORBIDDEN_JSON_KEYS
        }
    if isinstance(payload, list):
        return [sanitize_jsonb_payload(item) for item in payload]
    return payload


def _bound_waveform(raw_wave: Any, max_len: int = 128) -> list[float]:
    if not isinstance(raw_wave, list):
        return []
    out: list[float] = []
    for pt in raw_wave[:max_len]:
        try:
            val = float(pt)
            out.append(round(max(-1.0, min(1.0, val)), 4))
        except (TypeError, ValueError):
            continue
    return out


def _bound_spectrogram(raw_spec: Any, max_slices: int = 48, max_bands: int = 48) -> dict[str, Any] | None:
    if not isinstance(raw_spec, dict):
        return None
    slices = raw_spec.get("slices")
    if not isinstance(slices, list) or not slices:
        return None
    bounded_slices: list[list[int]] = []
    for sl in slices[:max_slices]:
        if not isinstance(sl, list):
            continue
        bounded_slices.append(
            [max(0, min(255, int(v))) for v in sl[:max_bands] if isinstance(v, (int, float))]
        )
    if not bounded_slices:
        return None
    bands = len(bounded_slices[0]) if bounded_slices[0] else 0
    if bands <= 0:
        return None
    return {
        "slices": bounded_slices,
        "bands": bands,
        "maxFreq": int(raw_spec.get("maxFreq") or 8000),
        "durationSec": float(raw_spec.get("durationSec") or 0),
    }


def sanitize_visualization_snapshot(raw_vis: dict[str, Any] | None) -> dict[str, Any] | None:
    """Bound optional waveform/spectrogram snapshot data for safe compact storage."""
    if not isinstance(raw_vis, dict):
        return None
    cleaned: dict[str, Any] = {}
    for key in ("primary", "audio1", "audio2"):
        slot = raw_vis.get(key)
        if isinstance(slot, dict):
            w = _bound_waveform(slot.get("waveform"))
            s = _bound_spectrogram(slot.get("spectrogram"))
            entry: dict[str, Any] = {}
            if w:
                entry["waveform"] = w
            if s:
                entry["spectrogram"] = s
            if isinstance(slot.get("acoustics"), dict):
                entry["acoustics"] = sanitize_jsonb_payload(slot["acoustics"])
            if entry:
                cleaned[key] = entry
    return cleaned or None


def compute_analysis_dedup_hash(
    *,
    user_id: uuid.UUID,
    analysis_type: str,
    analysis_result: str,
    audio_metadata: dict[str, Any],
    raw_scores: dict[str, Any],
    receipt_id: str | None = None,
) -> str:
    """Compute a deterministic SHA-256 fingerprint to deduplicate identical saves."""
    hash_obj: dict[str, Any] = {
        "user_id": str(user_id),
        "analysis_type": analysis_type,
        "analysis_result": analysis_result,
        "audio_metadata": sanitize_jsonb_payload(audio_metadata),
        "raw_scores": sanitize_jsonb_payload(raw_scores),
    }
    if receipt_id:
        hash_obj["receipt_id"] = str(receipt_id)
    canonical = json.dumps(
        hash_obj,
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


class AnalysisHistoryRepository:
    """User-scoped CRUD & deduplicated persistence for `analysis_history`."""

    @staticmethod
    def create_record(
        session: Session,
        *,
        user_id: uuid.UUID,
        analysis_type: str,
        analysis_result: str,
        analysis_category: str | None = None,
        title: str | None = None,
        parent_analysis_id: uuid.UUID | None = None,
        has_report: bool = False,
        risk_assessment: str | None = None,
        audio_metadata: dict[str, Any] | None = None,
        raw_scores: dict[str, Any] | None = None,
        model_versions: dict[str, Any] | None = None,
        processing_time_ms: float,
        detailed_result: dict[str, Any] | None = None,
        dedup_hash: str | None = None,
    ) -> tuple[AnalysisHistory, bool]:
        """Insert a new record or return existing duplicate when `dedup_hash` matches."""
        clean_audio_meta = sanitize_jsonb_payload(audio_metadata or {})
        clean_raw_scores = sanitize_jsonb_payload(raw_scores or {})
        clean_model_versions = sanitize_jsonb_payload(model_versions or {})
        clean_detailed = sanitize_jsonb_payload(detailed_result or {})
        resolved_cat = analysis_category or resolve_analysis_category(analysis_type)
        resolved_title = (title or "").strip()[:180] or default_analysis_title(
            analysis_type, clean_audio_meta
        )

        if dedup_hash:
            stmt = (
                pg_insert(AnalysisHistory)
                .values(
                    id=uuid.uuid4(),
                    user_id=user_id,
                    analysis_type=analysis_type,
                    analysis_category=resolved_cat,
                    title=resolved_title,
                    parent_analysis_id=parent_analysis_id,
                    has_report=bool(has_report),
                    analysis_result=analysis_result,
                    risk_assessment=risk_assessment,
                    audio_metadata=clean_audio_meta,
                    raw_scores=clean_raw_scores,
                    model_versions=clean_model_versions,
                    processing_time_ms=float(processing_time_ms),
                    detailed_result=clean_detailed,
                    dedup_hash=dedup_hash,
                )
                .on_conflict_do_nothing(
                    index_elements=["user_id", "analysis_type", "dedup_hash"],
                    index_where=AnalysisHistory.dedup_hash.is_not(None),
                )
                .returning(AnalysisHistory.id)
            )
            inserted_id = session.execute(stmt).scalar_one_or_none()
            if inserted_id is not None:
                row = AnalysisHistoryRepository.get_by_id_for_user(
                    session, record_id=inserted_id, user_id=user_id
                )
                assert row is not None
                return row, True

            existing = session.execute(
                select(AnalysisHistory).where(
                    AnalysisHistory.user_id == user_id,
                    AnalysisHistory.analysis_type == analysis_type,
                    AnalysisHistory.dedup_hash == dedup_hash,
                )
            ).scalar_one()
            return existing, False

        record = AnalysisHistory(
            user_id=user_id,
            analysis_type=analysis_type,
            analysis_category=resolved_cat,
            title=resolved_title,
            parent_analysis_id=parent_analysis_id,
            has_report=bool(has_report),
            analysis_result=analysis_result,
            risk_assessment=risk_assessment,
            audio_metadata=clean_audio_meta,
            raw_scores=clean_raw_scores,
            model_versions=clean_model_versions,
            processing_time_ms=float(processing_time_ms),
            detailed_result=clean_detailed,
            dedup_hash=None,
        )
        session.add(record)
        session.flush()
        return record, True

    @staticmethod
    def list_by_user(
        session: Session,
        *,
        user_id: uuid.UUID,
        analysis_type: str | None = None,
        analysis_category: str | None = None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
        sort: str = "newest",
        limit: int = 20,
        offset: int = 0,
    ) -> list[AnalysisHistory]:
        bounded_limit = max(1, min(limit, 100))
        bounded_offset = max(0, offset)
        stmt = select(AnalysisHistory).where(AnalysisHistory.user_id == user_id)
        if analysis_type is not None:
            stmt = stmt.where(AnalysisHistory.analysis_type == analysis_type)
        if analysis_category == "audio_comparison_all":
            stmt = stmt.where(
                AnalysisHistory.analysis_category.in_(["audio_comparison", "combined_analysis"])
            )
        elif analysis_category in {"quick_analysis", "audio_comparison", "combined_analysis"}:
            stmt = stmt.where(AnalysisHistory.analysis_category == analysis_category)
        if date_from is not None:
            stmt = stmt.where(AnalysisHistory.created_at >= date_from)
        if date_to is not None:
            stmt = stmt.where(AnalysisHistory.created_at <= date_to)

        order_cols = (
            (asc(AnalysisHistory.created_at), asc(AnalysisHistory.id))
            if sort == "oldest"
            else (desc(AnalysisHistory.created_at), desc(AnalysisHistory.id))
        )
        stmt = stmt.order_by(*order_cols).limit(bounded_limit).offset(bounded_offset)
        return list(session.execute(stmt).scalars().all())

    @staticmethod
    def get_by_id_for_user(
        session: Session, *, record_id: uuid.UUID, user_id: uuid.UUID
    ) -> AnalysisHistory | None:
        stmt = select(AnalysisHistory).where(
            AnalysisHistory.id == record_id,
            AnalysisHistory.user_id == user_id,
        )
        return session.execute(stmt).scalar_one_or_none()

    @staticmethod
    def rename_for_user(
        session: Session, *, record_id: uuid.UUID, user_id: uuid.UUID, title: str
    ) -> AnalysisHistory | None:
        record = AnalysisHistoryRepository.get_by_id_for_user(
            session, record_id=record_id, user_id=user_id
        )
        if record is None:
            return None
        record.title = title.strip()[:180]
        session.flush()
        return record

    @staticmethod
    def delete_for_user(
        session: Session, *, record_id: uuid.UUID, user_id: uuid.UUID
    ) -> bool:
        record = AnalysisHistoryRepository.get_by_id_for_user(
            session, record_id=record_id, user_id=user_id
        )
        if record is None:
            return False
        session.delete(record)
        session.flush()
        return True

    @staticmethod
    def delete_all_for_user(session: Session, *, user_id: uuid.UUID) -> int:
        res = session.execute(
            delete(AnalysisHistory).where(AnalysisHistory.user_id == user_id)
        )
        session.flush()
        return int(res.rowcount or 0)
