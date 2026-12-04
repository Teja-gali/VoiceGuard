"""Revoke direct authenticated INSERT on analysis_history to prevent Data API forgery.

Revision ID: 20261202_0002
Revises: 20261201_0001
Create Date: 2026-12-02
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "20261202_0002"
down_revision: Union[str, Sequence[str], None] = "20261201_0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        """
        DROP POLICY IF EXISTS analysis_history_insert_own ON public.analysis_history;
        REVOKE INSERT ON public.analysis_history FROM authenticated;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        GRANT INSERT ON public.analysis_history TO authenticated;
        CREATE POLICY analysis_history_insert_own
            ON public.analysis_history
            FOR INSERT
            TO authenticated
            WITH CHECK ((SELECT auth.uid()) = user_id);
        """
    )
