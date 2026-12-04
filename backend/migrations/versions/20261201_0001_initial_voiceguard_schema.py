"""Initial VoiceGuard Supabase schema (profiles, analysis_history, RLS policies).

Revision ID: 20261201_0001
Revises:
Create Date: 2026-12-01
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "20261201_0001"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "profiles",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            nullable=False,
        ),
        sa.Column("full_name", sa.String(length=150), nullable=True),
        sa.Column("avatar_url", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["id"],
            ["auth.users.id"],
            name="fk_profiles_id_auth_users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_profiles"),
        schema="public",
    )

    op.create_table(
        "analysis_history",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            nullable=False,
        ),
        sa.Column("analysis_type", sa.String(length=32), nullable=False),
        sa.Column("analysis_result", sa.String(length=64), nullable=False),
        sa.Column("risk_assessment", sa.String(length=32), nullable=True),
        sa.Column(
            "audio_metadata",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "raw_scores",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "model_versions",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("processing_time_ms", sa.Double(), nullable=False),
        sa.Column(
            "detailed_result",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("dedup_hash", sa.String(length=64), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "analysis_type IN ('detection', 'speaker_verification', 'combined')",
            name="ck_analysis_history_type",
        ),
        sa.CheckConstraint(
            "risk_assessment IS NULL OR risk_assessment IN "
            "('low', 'medium', 'high', 'untrusted_reference')",
            name="ck_analysis_history_risk",
        ),
        sa.CheckConstraint(
            "processing_time_ms >= 0",
            name="ck_analysis_history_proc_time_nonneg",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["auth.users.id"],
            name="fk_analysis_history_user_id_auth_users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_analysis_history"),
        schema="public",
    )

    op.create_index(
        "ix_analysis_history_user_created_at",
        "analysis_history",
        ["user_id", sa.text("created_at DESC")],
        unique=False,
        schema="public",
    )
    op.create_index(
        "ix_analysis_history_user_type_created_at",
        "analysis_history",
        ["user_id", "analysis_type", sa.text("created_at DESC")],
        unique=False,
        schema="public",
    )
    op.create_index(
        "uq_analysis_history_user_type_dedup",
        "analysis_history",
        ["user_id", "analysis_type", "dedup_hash"],
        unique=True,
        schema="public",
        postgresql_where=sa.text("dedup_hash IS NOT NULL"),
    )

    # Automatic `updated_at` timestamp maintenance on profiles updates
    op.execute(
        """
        CREATE OR REPLACE FUNCTION public.set_profiles_updated_at()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        AS $$
        BEGIN
            NEW.updated_at = now();
            RETURN NEW;
        END;
        $$;

        CREATE TRIGGER trg_profiles_updated_at
        BEFORE UPDATE ON public.profiles
        FOR EACH ROW
        EXECUTE FUNCTION public.set_profiles_updated_at();
        """
    )

    # Strict privilege restriction + Row Level Security (authenticated owners only; zero anon access)
    op.execute(
        """
        ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
        ALTER TABLE public.analysis_history ENABLE ROW LEVEL SECURITY;

        REVOKE ALL ON public.profiles FROM PUBLIC, anon;
        REVOKE ALL ON public.analysis_history FROM PUBLIC, anon;

        GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
        GRANT SELECT, INSERT, DELETE ON public.analysis_history TO authenticated;

        CREATE POLICY profiles_select_own
            ON public.profiles
            FOR SELECT
            TO authenticated
            USING ((SELECT auth.uid()) = id);

        CREATE POLICY profiles_insert_own
            ON public.profiles
            FOR INSERT
            TO authenticated
            WITH CHECK ((SELECT auth.uid()) = id);

        CREATE POLICY profiles_update_own
            ON public.profiles
            FOR UPDATE
            TO authenticated
            USING ((SELECT auth.uid()) = id)
            WITH CHECK ((SELECT auth.uid()) = id);

        CREATE POLICY analysis_history_select_own
            ON public.analysis_history
            FOR SELECT
            TO authenticated
            USING ((SELECT auth.uid()) = user_id);

        CREATE POLICY analysis_history_insert_own
            ON public.analysis_history
            FOR INSERT
            TO authenticated
            WITH CHECK ((SELECT auth.uid()) = user_id);

        CREATE POLICY analysis_history_delete_own
            ON public.analysis_history
            FOR DELETE
            TO authenticated
            USING ((SELECT auth.uid()) = user_id);
        """
    )


def downgrade() -> None:
    op.execute(
        """
        DROP POLICY IF EXISTS analysis_history_delete_own ON public.analysis_history;
        DROP POLICY IF EXISTS analysis_history_insert_own ON public.analysis_history;
        DROP POLICY IF EXISTS analysis_history_select_own ON public.analysis_history;
        DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
        DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
        DROP POLICY IF EXISTS profiles_select_own ON public.profiles;

        DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
        DROP FUNCTION IF EXISTS public.set_profiles_updated_at();
        """
    )
    op.drop_index(
        "uq_analysis_history_user_type_dedup",
        table_name="analysis_history",
        schema="public",
    )
    op.drop_index(
        "ix_analysis_history_user_type_created_at",
        table_name="analysis_history",
        schema="public",
    )
    op.drop_index(
        "ix_analysis_history_user_created_at",
        table_name="analysis_history",
        schema="public",
    )
    op.drop_table("analysis_history", schema="public")
    op.drop_table("profiles", schema="public")
