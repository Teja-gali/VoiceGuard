"""Atomic PostgreSQL repository for anonymous guest free-trial quota enforcement.

Guarantees:
- Persistent across page refreshes, browser restarts, and serverless cold starts.
- Row-level locking (`SELECT ... FOR UPDATE`) prevents concurrent race bypasses.
- Failed, invalid, cancelled, or timed-out analyses release `in_flight_count`
  without incrementing `completed_count`.
- Stale reservations older than `lock_ttl_sec` are reclaimed automatically so a
  serverless crash mid-inference can never permanently wedge a guest slot.
- Never stores raw audio, filenames, embeddings, scores, or user identifiers.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.auth.guest_trial import GuestQuotaError
from app.database.models import GuestTrial


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _clear_stale_lock(row: GuestTrial, now: datetime, lock_ttl_sec: int) -> None:
    if row.in_flight_count <= 0:
        row.in_flight_count = 0
        row.reserved_at = None
        return
    reserved_at = _as_utc(row.reserved_at)
    if reserved_at is None or (now - reserved_at) >= timedelta(seconds=max(15, lock_ttl_sec)):
        row.in_flight_count = 0
        row.reserved_at = None


class GuestTrialRepository:
    """Atomic DB operations backing the 2-analysis anonymous guest free trial."""

    @staticmethod
    def get_status(
        session: Session,
        *,
        guest_id_hash: str,
        max_analyses: int = 2,
        lock_ttl_sec: int = 150,
    ) -> dict:
        row = session.execute(
            select(GuestTrial).where(GuestTrial.guest_id_hash == guest_id_hash)
        ).scalar_one_or_none()
        if row is None:
            return {
                "limit": max_analyses,
                "used": 0,
                "in_flight": 0,
                "remaining": max_analyses,
                "exhausted": False,
            }
        now = datetime.now(timezone.utc)
        in_flight = row.in_flight_count
        reserved_at = _as_utc(row.reserved_at)
        if in_flight > 0 and (reserved_at is None or (now - reserved_at) >= timedelta(seconds=max(15, lock_ttl_sec))):
            in_flight = 0
        used = max(0, int(row.completed_count))
        remaining = max(0, max_analyses - used)
        return {
            "limit": max_analyses,
            "used": used,
            "in_flight": in_flight,
            "remaining": remaining,
            "exhausted": used >= max_analyses,
        }

    @staticmethod
    def reserve_slot(
        session: Session,
        *,
        guest_id_hash: str,
        ip_hash: str | None,
        endpoint: str,
        max_analyses: int = 2,
        ip_daily_cap: int = 10,
        lock_ttl_sec: int = 150,
    ) -> dict:
        """Atomically reserve one trial slot BEFORE running CPU inference."""
        now = datetime.now(timezone.utc)
        dialect_name = session.bind.dialect.name if session.bind is not None else ""

        if dialect_name == "postgresql":
            session.execute(
                text(
                    "INSERT INTO public.guest_trials "
                    "(guest_id_hash, ip_hash, completed_count, in_flight_count, last_endpoint, created_at, updated_at) "
                    "VALUES (:gid, :ip, 0, 0, :ep, :now, :now) "
                    "ON CONFLICT (guest_id_hash) DO NOTHING"
                ),
                {"gid": guest_id_hash, "ip": ip_hash, "ep": endpoint, "now": now},
            )
            row = session.execute(
                select(GuestTrial)
                .where(GuestTrial.guest_id_hash == guest_id_hash)
                .with_for_update()
            ).scalar_one()
        else:
            row = session.execute(
                select(GuestTrial).where(GuestTrial.guest_id_hash == guest_id_hash)
            ).scalar_one_or_none()
            if row is None:
                row = GuestTrial(
                    guest_id_hash=guest_id_hash,
                    ip_hash=ip_hash,
                    completed_count=0,
                    in_flight_count=0,
                    reserved_at=None,
                    last_endpoint=endpoint,
                    created_at=now,
                    updated_at=now,
                )
                session.add(row)
                session.flush()

        _clear_stale_lock(row, now, lock_ttl_sec)

        if row.completed_count >= max_analyses:
            raise GuestQuotaError(
                403,
                "GUEST_QUOTA_EXHAUSTED",
                "You've used your 2 free guest analyses. Create a free account or sign in to continue.",
                remaining=0,
            )

        if (row.completed_count + row.in_flight_count) >= max_analyses:
            raise GuestQuotaError(
                429,
                "GUEST_CONCURRENCY_LIMIT",
                "Another free analysis is already in progress. Wait for it to finish and try again.",
                remaining=max(0, max_analyses - row.completed_count),
            )

        # Secondary abuse protection across cookie/storage resets from the same IP hash
        if ip_hash and ip_daily_cap > 0:
            cutoff = now - timedelta(hours=24)
            recent_ip_total = session.execute(
                select(
                    func.coalesce(
                        func.sum(GuestTrial.completed_count + GuestTrial.in_flight_count),
                        0,
                    )
                ).where(
                    GuestTrial.ip_hash == ip_hash,
                    GuestTrial.updated_at >= cutoff,
                )
            ).scalar_one()
            if int(recent_ip_total) >= ip_daily_cap:
                raise GuestQuotaError(
                    429,
                    "GUEST_IP_RATE_LIMIT",
                    "Daily guest analysis limit reached for this network. Sign in for continued access.",
                    remaining=0,
                )

        row.in_flight_count += 1
        if row.reserved_at is None:
            row.reserved_at = now
        if ip_hash and not row.ip_hash:
            row.ip_hash = ip_hash
        row.last_endpoint = endpoint
        row.updated_at = now
        session.flush()

        return {
            "limit": max_analyses,
            "used": int(row.completed_count),
            "in_flight": int(row.in_flight_count),
            "remaining": max(0, max_analyses - int(row.completed_count)),
        }

    @staticmethod
    def commit_slot(
        session: Session,
        *,
        guest_id_hash: str,
        endpoint: str,
        max_analyses: int = 2,
    ) -> dict:
        """Finalize a reserved slot ONLY after AI inference succeeds."""
        now = datetime.now(timezone.utc)
        stmt = select(GuestTrial).where(GuestTrial.guest_id_hash == guest_id_hash)
        if session.bind is not None and session.bind.dialect.name == "postgresql":
            stmt = stmt.with_for_update()
        row = session.execute(stmt).scalar_one_or_none()
        if row is None:
            row = GuestTrial(
                guest_id_hash=guest_id_hash,
                completed_count=1,
                in_flight_count=0,
                reserved_at=None,
                last_endpoint=endpoint,
                created_at=now,
                updated_at=now,
            )
            session.add(row)
            session.flush()
            return {
                "limit": max_analyses,
                "used": 1,
                "remaining": max(0, max_analyses - 1),
                "exhausted": 1 >= max_analyses,
            }

        row.in_flight_count = max(0, int(row.in_flight_count) - 1)
        if row.in_flight_count == 0:
            row.reserved_at = None
        row.completed_count = min(max_analyses, int(row.completed_count) + 1)
        row.last_endpoint = endpoint
        row.updated_at = now
        session.flush()

        used = int(row.completed_count)
        return {
            "limit": max_analyses,
            "used": used,
            "remaining": max(0, max_analyses - used),
            "exhausted": used >= max_analyses,
        }

    @staticmethod
    def release_slot(session: Session, *, guest_id_hash: str) -> None:
        """Release a reserved slot WITHOUT consuming a credit (failed/cancelled/invalid)."""
        now = datetime.now(timezone.utc)
        stmt = select(GuestTrial).where(GuestTrial.guest_id_hash == guest_id_hash)
        if session.bind is not None and session.bind.dialect.name == "postgresql":
            stmt = stmt.with_for_update()
        row = session.execute(stmt).scalar_one_or_none()
        if row is None:
            return
        row.in_flight_count = max(0, int(row.in_flight_count) - 1)
        if row.in_flight_count == 0:
            row.reserved_at = None
        row.updated_at = now
        session.flush()
