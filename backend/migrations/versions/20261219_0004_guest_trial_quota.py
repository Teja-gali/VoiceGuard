"""Add persistent server-side anonymous guest trial quota table.

Revision ID: 20261219_0004
Revises: 20261204_0003
Create Date: 2026-12-19
"""

from __future__ import annotations

from pathlib import Path
from typing import Sequence, Union

from alembic import op

revision: str = "20261219_0004"
down_revision: Union[str, Sequence[str], None] = "20261204_0003"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_SQL_PATH = Path(__file__).resolve().parents[1] / "sql" / "004_guest_trial_quota.sql"


def upgrade() -> None:
    op.execute(_SQL_PATH.read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS public.guest_trials;")
