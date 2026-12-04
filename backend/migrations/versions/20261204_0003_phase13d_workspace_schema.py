"""Phase 13D additive schema migration for categories, reports, feedback, preferences & activity.

Revision ID: 20261204_0003
Revises: 20261202_0002
Create Date: 2026-12-04
"""

from __future__ import annotations

from pathlib import Path
from typing import Sequence, Union

from alembic import op

revision: str = "20261204_0003"
down_revision: Union[str, Sequence[str], None] = "20261202_0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_SQL_PATH = Path(__file__).resolve().parents[1] / "sql" / "003_phase13d_workspace_schema.sql"


def upgrade() -> None:
    op.execute(_SQL_PATH.read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE IF EXISTS public.user_activity;
        DROP TABLE IF EXISTS public.user_preferences;
        DROP TABLE IF EXISTS public.analysis_feedback;
        DROP TABLE IF EXISTS public.reports;
        DROP POLICY IF EXISTS analysis_history_update_own ON public.analysis_history;
        REVOKE UPDATE ON public.analysis_history FROM authenticated;
        DROP INDEX IF EXISTS ix_analysis_history_user_category_created_at;
        ALTER TABLE public.analysis_history
            DROP CONSTRAINT IF EXISTS ck_analysis_history_category,
            DROP COLUMN IF EXISTS has_report,
            DROP COLUMN IF EXISTS parent_analysis_id,
            DROP COLUMN IF EXISTS title,
            DROP COLUMN IF EXISTS analysis_category;
        """
    )
