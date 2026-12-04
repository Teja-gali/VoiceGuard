"""Shared bounded-concurrency and CPU timeout guard for inference endpoints.

Protects memory-constrained CPU environments (e.g., 8 GB RAM laptops or
free-tier containers) by bounding simultaneous PyTorch executions while
failing cleanly with HTTP 503/504 when overloaded or timed out.

Crucially, the concurrency semaphore remains held until the underlying worker
thread finishes executing — even if the HTTP request timed out (504) or the
client disconnected — preventing subsequent requests from spawning overlapping
CPU inference threads alongside an already-running timed-out thread.
"""

from __future__ import annotations

import asyncio
import threading
from typing import Any, Callable, TypeVar

from fastapi import HTTPException, Request, status

from app.config import settings

T = TypeVar("T")


def get_inference_semaphore(request: Request) -> asyncio.Semaphore:
    """Return the app-wide inference semaphore initialized in FastAPI lifespan."""
    sem = getattr(request.app.state, "inference_semaphore", None)
    if sem is None:
        sem = asyncio.Semaphore(max(1, int(settings.INFERENCE_MAX_CONCURRENCY)))
        request.app.state.inference_semaphore = sem
    return sem


async def run_bounded_cpu_inference(
    request: Request,
    fn: Callable[..., T],
    /,
    *args: Any,
    timeout_sec: float | None = None,
    **kwargs: Any,
) -> T:
    """Acquire bounded inference slot and execute blocking CPU work with timeout."""
    sem = get_inference_semaphore(request)
    effective_timeout = (
        float(settings.INFERENCE_TIMEOUT_SEC) if timeout_sec is None else float(timeout_sec)
    )
    queue_timeout = float(settings.INFERENCE_QUEUE_TIMEOUT_SEC)

    try:
        await asyncio.wait_for(sem.acquire(), timeout=queue_timeout)
    except asyncio.TimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Analysis queue is busy on CPU; please retry in a few seconds."
            ),
        ) from exc

    loop = asyncio.get_running_loop()
    release_lock = threading.Lock()
    released = False

    def _release_once() -> None:
        nonlocal released
        with release_lock:
            if released:
                return
            released = True
        if not loop.is_closed():
            try:
                loop.call_soon_threadsafe(sem.release)
            except RuntimeError:
                pass

    def _worker_exec() -> T:
        try:
            return fn(*args, **kwargs)
        finally:
            # Release slot ONLY after CPU work completes so timed-out threads
            # cannot be overlapped by subsequent requests.
            _release_once()

    try:
        worker_future = loop.run_in_executor(None, _worker_exec)
    except BaseException:
        _release_once()
        raise

    try:
        return await asyncio.wait_for(asyncio.shield(worker_future), timeout=effective_timeout)
    except asyncio.TimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=(
                f"CPU audio inference timed out after {effective_timeout:.0f}s. "
                "Try a shorter recording or first-window detection mode."
            ),
        ) from exc
    except BaseException:
        if worker_future.done():
            _release_once()
        raise
