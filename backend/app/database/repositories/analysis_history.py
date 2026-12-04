"""Repository helpers for `public.analysis_history`.

Security & storage optimization guarantees:
- Every query filters explicitly by `user_id` (required because server connections
  via Supabase Session Pooler may use a role with `BYPASSRLS`).
- Original audio payloads and biometric speaker embedding vectors are stripped
  before JSONB storage.
- Optional `dedup_hash` prevents duplicate rows per `(user_id, analysis_type, dedup_hash)`.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from typing import Any

from sqlalchemy import desc, select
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


def compute_analysis_dedup_hash(
    *,
    user_id: uuid.UUID,
    analysis_type: str,
    analysis_result: str,
    audio_metadata: dict[str, Any],
    raw_scores: dict[str, Any],
) -> str:
    """Compute a deterministic SHA-256 fingerprint to deduplicate identical saves."""
    canonical = json.dumps(
        {
            "user_id": str(user_id),
            "analysis_type": analysis_type,
            "analysis_result": analysis_result,
            "audio_metadata": sanitize_jsonb_payload(audio_metadata),
            "raw_scores": sanitize_jsonb_payload(raw_scores),
        },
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
        risk_assessment: str | None = None,
        audio_metadata: dict[str, Any] | None = None,
        raw_scores: dict[str, Any] | None = None,
        model_versions: dict[str, Any] | None = None,
        processing_time_ms: float,
        detailed_result: dict[str, Any] | None = None,
        dedup_hash: str | None = None,
    ) -> tuple[AnalysisHistory, bool]:
        """Insert a new record or return existing duplicate when `dedup_hash` matches.

        Returns `(record, created)` where `created` is False if a matching
        `(user_id, analysis_type, dedup_hash)` record already existed.
        """
        clean_audio_meta = sanitize_jsonb_payload(audio_metadata or {})
        clean_raw_scores = sanitize_jsonb_payload(raw_scores or {})
        clean_model_versions = sanitize_jsonb_payload(model_versions or {})
        clean_detailed = sanitize_jsonb_payload(detailed_result or {})

        if dedup_hash:
            stmt = (
                pg_insert(AnalysisHistory)
                .values(
                    id=uuid.uuid4(),
                    user_id=user_id,
                    analysis_type=analysis_type,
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
        limit: int = 20,
        offset: int = 0,
    ) -> list[AnalysisHistory]:
        bounded_limit = max(1, min(limit, 100))
        bounded_offset = max(0, offset)
        stmt = select(AnalysisHistory).where(AnalysisHistory.user_id == user_id)
        if analysis_type is not None:
            stmt = stmt.where(AnalysisHistory.analysis_type == analysis_type)
        stmt = (
            stmt.order_by(desc(AnalysisHistory.created_at), desc(AnalysisHistory.id))
            .limit(bounded_limit)
            .offset(bounded_offset)
        )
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
