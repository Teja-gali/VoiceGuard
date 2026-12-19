"""Supabase PostgreSQL connection manager, pooling, and health checks.

Security note on RLS & privileged PostgreSQL roles:
FastAPI's `DATABASE_URL` typically authenticates as the `postgres` role (or a
pooler role with `BYPASSRLS`), which bypasses PostgreSQL Row Level Security.
Therefore:
1. Never expose unauthenticated history/profile endpoints.
2. Every repository query must explicitly filter by verified `user_id` in Phase 10+.
3. Direct client access via Supabase Data API remains protected by strict RLS
   policies (`authenticated` role only; zero `anon` access).
"""

from __future__ import annotations

import logging
import re
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
import json
from typing import Any
import uuid
from urllib.parse import urlparse, urlunparse

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import QueuePool

from app.config import _encode_unencoded_userinfo, normalize_sqlalchemy_database_url, settings

logger = logging.getLogger(__name__)

_SECRET_URL_RE = re.compile(r"([a-zA-Z0-9+._-]+://[^:/@\s]+:)([^@\s]+)(@)")


def mask_database_url(url: str) -> str:
    """Return a sanitized DSN with any password replaced by '***'."""
    if not url:
        return ""
    try:
        normalized = _encode_unencoded_userinfo(url.strip())
        parsed = urlparse(normalized)
        if parsed.password is None:
            return _SECRET_URL_RE.sub(r"\1***\3", url)
        user = parsed.username or ""
        host = parsed.hostname or ""
        port = f":{parsed.port}" if parsed.port else ""
        netloc = f"{user}:***@{host}{port}" if user else f"{host}{port}"
        return urlunparse(parsed._replace(netloc=netloc))
    except Exception:
        return _SECRET_URL_RE.sub(r"\1***\3", url)


def sanitize_db_error(exc: Exception) -> str:
    """Redact credentials/DSN details from database exception messages."""
    raw = str(exc).splitlines()[0] if str(exc) else exc.__class__.__name__
    cleaned = _SECRET_URL_RE.sub(r"\1***\3", raw)
    lowered = cleaned.lower()
    if "password authentication failed" in lowered or "invalid authorization" in lowered:
        return "PostgreSQL authentication failed (check DATABASE_URL credentials)."
    if "timeout expired" in lowered or "timed out" in lowered:
        return "PostgreSQL connection timed out."
    if "could not translate host name" in lowered or "getaddrinfo failed" in lowered:
        return "PostgreSQL host unreachable."
    if "connection refused" in lowered or "failed to connect" in lowered:
        return "PostgreSQL connection refused."
    return cleaned[:240]


class DatabaseError(RuntimeError):
    """Raised when a required database operation cannot complete."""


class DatabaseManager:
    """Manages SQLAlchemy QueuePool engine lifecycle for Supabase PostgreSQL."""

    def __init__(
        self,
        *,
        database_url: str | None = None,
        pool_size: int | None = None,
        max_overflow: int | None = None,
        pool_timeout: int | None = None,
        pool_recycle: int | None = None,
        connect_timeout: int | None = None,
    ) -> None:
        raw_url = database_url if database_url is not None else settings.get_sqlalchemy_database_url()
        self.database_url = normalize_sqlalchemy_database_url(raw_url)
        self.pool_size = pool_size if pool_size is not None else settings.DB_POOL_SIZE
        self.max_overflow = max_overflow if max_overflow is not None else settings.DB_MAX_OVERFLOW
        self.pool_timeout = pool_timeout if pool_timeout is not None else settings.DB_POOL_TIMEOUT
        self.pool_recycle = pool_recycle if pool_recycle is not None else settings.DB_POOL_RECYCLE
        self.connect_timeout = (
            connect_timeout if connect_timeout is not None else settings.DB_CONNECT_TIMEOUT
        )
        self._engine: Engine | None = None
        self._session_factory: sessionmaker[Session] | None = None
        self.last_error: str | None = None

    @property
    def is_configured(self) -> bool:
        return bool(self.database_url)

    @property
    def engine(self) -> Engine:
        if self._engine is None:
            if not self.database_url:
                raise DatabaseError("DATABASE_URL is not configured.")
            kwargs: dict[str, Any] = {
                "poolclass": QueuePool,
                "pool_size": self.pool_size,
                "max_overflow": self.max_overflow,
                "pool_timeout": self.pool_timeout,
                "pool_recycle": self.pool_recycle,
                "pool_pre_ping": True,
                "future": True,
            }
            if self.database_url.startswith("postgresql"):
                kwargs["connect_args"] = {"connect_timeout": self.connect_timeout}
            self._engine = create_engine(self.database_url, **kwargs)
            self._session_factory = sessionmaker(
                bind=self._engine,
                autoflush=False,
                autocommit=False,
                expire_on_commit=False,
            )
        return self._engine

    @contextmanager
    def session(self) -> Iterator[Session]:
        """Yield a transactional SQLAlchemy session."""
        _ = self.engine
        assert self._session_factory is not None
        db = self._session_factory()
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def startup_check(self) -> dict[str, Any]:
        """Verify PostgreSQL connectivity at startup without crashing AI inference."""
        if not self.is_configured:
            self.last_error = "DATABASE_URL is not set."
            logger.warning("Database startup skipped: DATABASE_URL is not configured.")
            return self.check_health(verify_tables=False)

        status = self.check_health(verify_tables=True)
        if status["status"] == "ok":
            logger.info(
                "PostgreSQL connected (%s, latency=%.1f ms)",
                mask_database_url(self.database_url),
                status["latency_ms"] or 0.0,
            )
        else:
            logger.warning(
                "PostgreSQL unavailable during startup (%s): %s. "
                "AI endpoints remain active without database persistence.",
                mask_database_url(self.database_url),
                status.get("error"),
            )
        return status

    def check_health(self, *, verify_tables: bool = False) -> dict[str, Any]:
        """Execute a lightweight `SELECT 1` probe and optional schema check."""
        if not self.is_configured:
            return {
                "configured": False,
                "status": "unconfigured",
                "dialect": None,
                "pool_mode": None,
                "latency_ms": None,
                "tables_present": None,
                "error": None,
            }

        parsed = urlparse(self.database_url)
        pool_mode = "session_pooler" if "pooler.supabase.com" in (parsed.hostname or "") else "direct"
        t0 = time.perf_counter()
        try:
            with self.engine.connect() as conn:
                conn.execute(text("SELECT 1"))
                tables_present = None
                if verify_tables:
                    insp = inspect(conn)
                    tables_present = {
                        "profiles": insp.has_table("profiles", schema="public"),
                        "analysis_history": insp.has_table("analysis_history", schema="public"),
                        "guest_trials": insp.has_table("guest_trials", schema="public"),
                    }
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            self.last_error = None
            return {
                "configured": True,
                "status": "ok",
                "dialect": "postgresql",
                "pool_mode": pool_mode,
                "latency_ms": latency_ms,
                "tables_present": tables_present,
                "error": None,
            }
        except (OperationalError, SQLAlchemyError, OSError, ValueError) as exc:
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            sanitized = sanitize_db_error(exc)
            self.last_error = sanitized
            return {
                "configured": True,
                "status": "unavailable",
                "dialect": "postgresql",
                "pool_mode": pool_mode,
                "latency_ms": latency_ms,
                "tables_present": None,
                "error": sanitized,
            }

    async def check_health_async(self, *, verify_tables: bool = False) -> dict[str, Any]:
        """Non-blocking database health check executed on Starlette threadpool."""
        return await run_in_threadpool(self.check_health, verify_tables=verify_tables)

    async def run_in_session(self, fn: Callable[[Session], Any]) -> Any:
        """Execute a synchronous repository operation safely off the event loop."""

        def _execute() -> Any:
            with self.session() as db:
                return fn(db)

        return await run_in_threadpool(_execute)

    @contextmanager
    def user_session(self, user_id: uuid.UUID) -> Iterator[Session]:
        """Yield a least-privilege RLS-enforced transaction scoped to `user_id`."""
        with self.session() as db:
            if self.database_url.startswith("postgresql"):
                db.execute(text("SET LOCAL ROLE authenticated"))
                db.execute(
                    text("SELECT set_config('request.jwt.claims', :claims, true)"),
                    {"claims": json.dumps({"sub": str(user_id), "role": "authenticated"})},
                )
            yield db

    async def run_in_user_session(
        self, user_id: uuid.UUID, fn: Callable[[Session], Any]
    ) -> Any:
        """Execute a least-privilege RLS-scoped repository operation on threadpool."""

        def _execute() -> Any:
            with self.user_session(user_id) as db:
                return fn(db)

        return await run_in_threadpool(_execute)

    def dispose(self) -> None:
        """Close pooled database connections on shutdown."""
        if self._engine is not None:
            self._engine.dispose()
            self._engine = None
            self._session_factory = None
