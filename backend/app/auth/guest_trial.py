"""Signed anonymous guest identity and quota error primitives.

Design & documented limitations:
- Each anonymous browser receives an opaque UUIDv4 guest ID wrapped in an
  HMAC-SHA256 signed token (`<guest_id>.<sig_hex>`).
- Primary storage is an `HttpOnly` cookie (`vg_guest_trial`); an optional
  `X-VoiceGuard-Guest-Token` header carries the exact same server-signed token
  as a fallback when cross-site third-party cookies are blocked (e.g., Safari ITP).
- Clients cannot forge IDs or reset counts by editing localStorage/cookies; only
  a SHA-256 hex digest of the guest ID (`guest_id_hash`) is persisted in
  `public.guest_trials` alongside a salted SHA-256 digest of the client IP.
- Known limitation: clearing browser cookies/storage AND changing IP/network can
  mint a fresh guest ID (inherent to zero-login trials). A secondary per-IP-hash
  24-hour cap (`GUEST_TRIAL_IP_DAILY_CAP`) mitigates automated resets while
  accommodating shared NAT / home / campus Wi-Fi.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import uuid
from dataclasses import dataclass

from fastapi import Request, Response

from app.config import settings

GUEST_COOKIE_NAME = "vg_guest_trial"
GUEST_HEADER_NAME = "X-VoiceGuard-Guest-Token"
_GUEST_COOKIE_MAX_AGE_SEC = 60 * 60 * 24 * 90  # 90 days
_EPHEMERAL_DEV_KEY = secrets.token_urlsafe(32)
_UUID_HEX_RE = re.compile(r"^[0-9a-f]{32}$")
_SIG_HEX_RE = re.compile(r"^[0-9a-f]{64}$")


class GuestQuotaError(RuntimeError):
    """Typed error mapped to structured HTTP responses for guest trial enforcement."""

    def __init__(self, status_code: int, code: str, detail: str, *, remaining: int = 0) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.code = code
        self.detail = detail
        self.remaining = remaining


@dataclass(frozen=True)
class GuestIdentity:
    """Verified anonymous guest token metadata (hashed for DB persistence)."""

    guest_id: str
    signed_token: str
    guest_id_hash: str
    ip_hash: str | None
    minted_new: bool


def _derive_hmac_key() -> bytes:
    """Stable cross-lambda HMAC key without falling back to a public literal."""
    dedicated = (settings.GUEST_TOKEN_SECRET or "").strip()
    if dedicated:
        return hashlib.sha256(f"vg-guest-v1|{dedicated}".encode("utf-8")).digest()

    app_secret = (settings.SECRET_KEY or "").strip()
    if app_secret and app_secret not in {"change-this-in-production", "your-secret-key-change-me"}:
        return hashlib.sha256(f"vg-guest-v1|{app_secret}".encode("utf-8")).digest()

    # On serverless hosts where SECRET_KEY wasn't overridden, derive a deterministic
    # per-deployment key from server-side DB / Supabase credentials so sibling
    # lambdas verify identical signatures without exposing any credential value.
    seed = f"{settings.SUPABASE_URL}|{settings.DATABASE_URL}".strip("|")
    if seed:
        return hashlib.sha256(f"vg-guest-v1|{seed}".encode("utf-8")).digest()

    return _EPHEMERAL_DEV_KEY.encode("utf-8")


def sign_guest_id(guest_id: str) -> str:
    """Wrap a 32-hex UUID guest ID in an HMAC-SHA256 signed token."""
    clean_id = guest_id.lower().strip()
    sig = hmac.new(_derive_hmac_key(), clean_id.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{clean_id}.{sig}"


def verify_guest_token(token: str | None) -> str | None:
    """Verify HMAC signature and return the canonical 32-hex guest ID, or None."""
    if not token or not isinstance(token, str):
        return None
    parts = token.strip().split(".")
    if len(parts) != 2:
        return None
    guest_id, provided_sig = parts[0].lower(), parts[1].lower()
    if not _UUID_HEX_RE.match(guest_id) or not _SIG_HEX_RE.match(provided_sig):
        return None
    expected_sig = hmac.new(
        _derive_hmac_key(), guest_id.encode("ascii"), hashlib.sha256
    ).hexdigest()
    if not hmac.compare_digest(expected_sig, provided_sig):
        return None
    return guest_id


def hash_guest_id(guest_id: str) -> str:
    """SHA-256 hex digest persisted as primary key in `public.guest_trials`."""
    return hashlib.sha256(f"vg-gid|{guest_id}".encode("utf-8")).hexdigest()


def extract_client_ip_hash(request: Request) -> str | None:
    """Extract forwarded client IP (Vercel/proxy safe) and return salted SHA-256 hash."""
    forwarded = request.headers.get("x-forwarded-for", "")
    raw_ip = forwarded.split(",")[0].strip() if forwarded else ""
    if not raw_ip:
        raw_ip = request.headers.get("x-real-ip", "").strip()
    if not raw_ip and request.client:
        raw_ip = (request.client.host or "").strip()
    if not raw_ip:
        return None
    return hmac.new(_derive_hmac_key(), f"vg-ip|{raw_ip}".encode("utf-8"), hashlib.sha256).hexdigest()


def resolve_guest_identity(request: Request, *, mint_if_missing: bool = True) -> GuestIdentity:
    """Resolve verified guest identity from HttpOnly cookie or signed header."""
    raw_cookie = request.cookies.get(GUEST_COOKIE_NAME)
    raw_header = request.headers.get(GUEST_HEADER_NAME)

    verified_id = verify_guest_token(raw_cookie) or verify_guest_token(raw_header)
    minted_new = False
    if verified_id is None:
        if not mint_if_missing:
            verified_id = uuid.uuid4().hex
            minted_new = True
        else:
            verified_id = uuid.uuid4().hex
            minted_new = True

    signed = sign_guest_id(verified_id)
    return GuestIdentity(
        guest_id=verified_id,
        signed_token=signed,
        guest_id_hash=hash_guest_id(verified_id),
        ip_hash=extract_client_ip_hash(request),
        minted_new=minted_new,
    )


def attach_guest_cookie(response: Response, request: Request, identity: GuestIdentity) -> None:
    """Set the HttpOnly signed cookie with HTTPS/cross-site attributes when appropriate."""
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "http").lower()
    is_https = proto.startswith("https")
    response.set_cookie(
        key=GUEST_COOKIE_NAME,
        value=identity.signed_token,
        max_age=_GUEST_COOKIE_MAX_AGE_SEC,
        httponly=True,
        secure=is_https,
        samesite="none" if is_https else "lax",
        path="/",
    )
    response.headers[GUEST_HEADER_NAME] = identity.signed_token
