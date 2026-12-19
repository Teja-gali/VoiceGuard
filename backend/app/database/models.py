"""SQLAlchemy ORM models for VoiceGuard PostgreSQL tables.

Tables in `public` schema:
- `profiles`: User profile metadata linked 1:1 to `auth.users(id)` (Supabase Auth).
- `analysis_history`: Detection, audio comparison, and combined analysis results
  stored with JSONB payloads, category mapping, and strict user ownership keys.
- `reports`: Private versioned reproducible report snapshots per authenticated user.
- `analysis_feedback`: User feedback linked to saved analyses without mutating models.
- `user_preferences`: Privacy & appearance settings (auto-save toggles, motion).
- `user_activity`: Recent authenticated workspace audit events per user.

Note: Passwords, raw audio files, and biometric speaker embeddings are intentionally
excluded from all custom database tables.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
    UniqueConstraint,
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
    analysis_category: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
        default="quick_analysis",
        server_default=text("'quick_analysis'"),
    )
    title: Mapped[str | None] = mapped_column(String(180), nullable=True)
    parent_analysis_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey(
            "analysis_history.id",
            ondelete="SET NULL",
            name="fk_analysis_history_parent_id",
        ),
        nullable=True,
    )
    has_report: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
    )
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
            "analysis_category IN ('quick_analysis', 'audio_comparison', 'combined_analysis')",
            name="ck_analysis_history_category",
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
            "ix_analysis_history_user_category_created_at",
            "user_id",
            "analysis_category",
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


class ReportRecord(Base):
    """Private versioned reproducible PDF report snapshots scoped per user."""

    __tablename__ = "reports"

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
            name="fk_reports_user_id_auth_users",
        ),
        nullable=False,
    )
    analysis_id: Mapped[uuid.UUID | None] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey(
            "analysis_history.id",
            ondelete="SET NULL",
            name="fk_reports_analysis_id",
        ),
        nullable=True,
    )
    report_code: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    analysis_category: Mapped[str] = mapped_column(String(32), nullable=False)
    analysis_result: Mapped[str] = mapped_column(String(64), nullable=False)
    version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default=text("1"),
    )
    is_favorite: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
    )
    download_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default=text("1"),
    )
    snapshot_payload: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    estimated_size_bytes: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
    )
    dedup_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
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

    __table_args__ = (
        CheckConstraint(
            "analysis_category IN ('quick_analysis', 'audio_comparison', 'combined_analysis')",
            name="ck_reports_category",
        ),
        CheckConstraint("version >= 1", name="ck_reports_version_pos"),
        CheckConstraint("download_count >= 0", name="ck_reports_downloads_nonneg"),
        Index("ix_reports_user_created_at", "user_id", text("created_at DESC")),
        Index("ix_reports_user_category_created_at", "user_id", "analysis_category", text("created_at DESC")),
        Index(
            "uq_reports_user_dedup_key",
            "user_id",
            "dedup_key",
            unique=True,
            postgresql_where=text("dedup_key IS NOT NULL"),
        ),
    )


class AnalysisFeedback(Base):
    """User accuracy feedback kept separate from immutable AI predictions."""

    __tablename__ = "analysis_feedback"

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
            name="fk_feedback_user_id_auth_users",
        ),
        nullable=False,
    )
    analysis_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey(
            "analysis_history.id",
            ondelete="CASCADE",
            name="fk_feedback_analysis_id",
        ),
        nullable=False,
    )
    feedback_choice: Mapped[str] = mapped_column(String(32), nullable=False)
    expected_label: Mapped[str | None] = mapped_column(String(48), nullable=True)
    comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    model_version: Mapped[str | None] = mapped_column(String(160), nullable=True)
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

    __table_args__ = (
        CheckConstraint(
            "feedback_choice IN ('correct', 'incorrect', 'not_sure')",
            name="ck_feedback_choice",
        ),
        CheckConstraint(
            "expected_label IS NULL OR expected_label IN "
            "('human_voice', 'ai_generated_voice', 'same_speaker', 'different_speaker', 'not_sure')",
            name="ck_feedback_expected_label",
        ),
        UniqueConstraint("user_id", "analysis_id", name="uq_feedback_user_analysis"),
    )


class UserPreferences(Base):
    """User privacy, saving, and appearance preferences."""

    __tablename__ = "user_preferences"

    user_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True),
        ForeignKey(
            "auth.users.id",
            ondelete="CASCADE",
            name="fk_user_preferences_user_id_auth_users",
        ),
        primary_key=True,
    )
    auto_save_analyses: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
    )
    auto_save_reports: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
    )
    background_animations: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("true"),
    )
    reduced_motion: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("false"),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class UserActivity(Base):
    """Relevant workspace activity feed scoped strictly per user."""

    __tablename__ = "user_activity"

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
            name="fk_user_activity_user_id_auth_users",
        ),
        nullable=False,
    )
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    analysis_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    report_id: Mapped[uuid.UUID | None] = mapped_column(PG_UUID(as_uuid=True), nullable=True)
    summary: Mapped[str] = mapped_column(String(280), nullable=False)
    metadata_json: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    __table_args__ = (
        Index("ix_user_activity_user_created_at", "user_id", text("created_at DESC")),
    )


class GuestTrial(Base):
    """Anonymous guest free-trial quota tracker (hashed IDs only, no audio/history)."""

    __tablename__ = "guest_trials"

    guest_id_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    ip_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    completed_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
    )
    in_flight_count: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
    )
    reserved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    last_endpoint: Mapped[str | None] = mapped_column(String(32), nullable=True)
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

    __table_args__ = (
        CheckConstraint(
            "completed_count >= 0 AND completed_count <= 2",
            name="ck_guest_trials_completed_range",
        ),
        CheckConstraint(
            "in_flight_count >= 0",
            name="ck_guest_trials_in_flight_nonneg",
        ),
        CheckConstraint(
            "last_endpoint IS NULL OR last_endpoint IN ('detection', 'speaker_verification', 'combined')",
            name="ck_guest_trials_endpoint",
        ),
        Index(
            "ix_guest_trials_ip_hash_updated_at",
            "ip_hash",
            text("updated_at DESC"),
        ),
    )
