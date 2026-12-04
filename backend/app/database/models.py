"""SQLAlchemy ORM models for VoiceGuard PostgreSQL tables.

Tables in `public` schema:
- `profiles`: User profile metadata linked 1:1 to `auth.users(id)` (Supabase Auth).
- `analysis_history`: Detection, speaker verification, and combined analysis results
  stored with JSONB payloads and strict user ownership keys.

Note: Passwords, raw audio files, and biometric speaker embeddings are intentionally
excluded from all custom database tables.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    String,
    Table,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    """Base class for VoiceGuard PostgreSQL ORM models."""


# External Supabase-managed table reference so SQLAlchemy ForeignKey resolution
# understands `auth.users(id)` without creating or modifying the `auth` schema.
AUTH_USERS_TABLE = Table(
    "users",
    Base.metadata,
    Column("id", PG_UUID(as_uuid=True), primary_key=True),
    schema="auth",
    info={"skip_autogenerate": True},
)


class Profile(Base):
    """User profile linked to Supabase Auth (`auth.users`)."""

    __tablename__ = "profiles"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey("auth.users.id", ondelete="CASCADE", name="fk_profiles_id_auth_users"),
        primary_key=True,
    )
    full_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class AnalysisHistory(Base):
    """Persisted analysis metadata and JSONB model outputs per authenticated user."""

    __tablename__ = "analysis_history"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey(
            "auth.users.id",
            ondelete="CASCADE",
            name="fk_analysis_history_user_id_auth_users",
        ),
        nullable=False,
    )
    analysis_type: Mapped[str] = mapped_column(String(32), nullable=False)
    analysis_result: Mapped[str] = mapped_column(String(64), nullable=False)
    risk_assessment: Mapped[str | None] = mapped_column(String(32), nullable=True)
    audio_metadata: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    raw_scores: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    model_versions: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    processing_time_ms: Mapped[float] = mapped_column(Float, nullable=False)
    detailed_result: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    dedup_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    __table_args__ = (
        CheckConstraint(
            "analysis_type IN ('detection', 'speaker_verification', 'combined')",
            name="ck_analysis_history_type",
        ),
        CheckConstraint(
            "risk_assessment IS NULL OR risk_assessment IN "
            "('low', 'medium', 'high', 'untrusted_reference')",
            name="ck_analysis_history_risk",
        ),
        CheckConstraint(
            "processing_time_ms >= 0",
            name="ck_analysis_history_proc_time_nonneg",
        ),
        Index(
            "ix_analysis_history_user_created_at",
            "user_id",
            text("created_at DESC"),
        ),
        Index(
            "ix_analysis_history_user_type_created_at",
            "user_id",
            "analysis_type",
            text("created_at DESC"),
        ),
        Index(
            "uq_analysis_history_user_type_dedup",
            "user_id",
            "analysis_type",
            "dedup_hash",
            unique=True,
            postgresql_where=text("dedup_hash IS NOT NULL"),
        ),
    )
