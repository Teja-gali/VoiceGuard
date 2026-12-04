"""Repository helpers for `public.profiles`.

All methods require an explicit `user_id` so server-side code enforces user
ownership even when connected through a PostgreSQL role that bypasses RLS.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database.models import Profile


class ProfileRepository:
    """CRUD helpers scoped strictly to a single `auth.users` ID."""

    @staticmethod
    def get_by_id(session: Session, user_id: uuid.UUID) -> Profile | None:
        stmt = select(Profile).where(Profile.id == user_id)
        return session.execute(stmt).scalar_one_or_none()

    @staticmethod
    def upsert_profile(
        session: Session,
        *,
        user_id: uuid.UUID,
        full_name: str | None = None,
        avatar_url: str | None = None,
    ) -> Profile:
        profile = ProfileRepository.get_by_id(session, user_id)
        if profile is None:
            profile = Profile(
                id=user_id,
                full_name=full_name,
                avatar_url=avatar_url,
            )
            session.add(profile)
        else:
            if full_name is not None:
                profile.full_name = full_name
            if avatar_url is not None:
                profile.avatar_url = avatar_url
        session.flush()
        return profile

    @staticmethod
    def update_profile(
        session: Session,
        *,
        user_id: uuid.UUID,
        full_name: str | None = None,
        avatar_url: str | None = None,
    ) -> Profile | None:
        profile = ProfileRepository.get_by_id(session, user_id)
        if profile is None:
            return None
        if full_name is not None:
            profile.full_name = full_name
        if avatar_url is not None:
            profile.avatar_url = avatar_url
        session.flush()
        return profile
