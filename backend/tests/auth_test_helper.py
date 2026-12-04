"""Shared cryptographic ES256 test JWT helper for authenticated backend API tests."""

from __future__ import annotations

import time
import uuid

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from jose import jwk as jose_jwk
from jose import jwt

from app.auth.supabase_jwt import SupabaseJWTVerifier

_TEST_ISSUER = "https://example-project.supabase.co/auth/v1"
_TEST_JWKS_URL = f"{_TEST_ISSUER}/.well-known/jwks.json"
_TEST_AUDIENCE = "authenticated"


def install_test_jwt_auth(
    app,
    *,
    user_id: uuid.UUID | None = None,
    email: str = "tester@example.com",
    full_name: str = "Test Researcher",
) -> tuple[str, uuid.UUID]:
    """Attach an isolated ES256 JWKS verifier to `app.state` and return `(token, user_id)`."""
    priv = ec.generate_private_key(ec.SECP256R1())
    priv_pem = priv.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    pub_pem = priv.public_key().public_bytes(
        serialization.Encoding.PEM,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    kid = "test-suite-kid"
    jwk_dict = jose_jwk.construct(pub_pem, algorithm="ES256").to_dict()
    jwk_dict["kid"] = kid
    jwk_dict["use"] = "sig"
    jwk_dict["alg"] = "ES256"

    uid = user_id or uuid.uuid4()
    now = int(time.time())
    token = jwt.encode(
        {
            "sub": str(uid),
            "email": email,
            "role": "authenticated",
            "iss": _TEST_ISSUER,
            "aud": _TEST_AUDIENCE,
            "iat": now,
            "exp": now + 3600,
            "user_metadata": {"full_name": full_name},
            "app_metadata": {"provider": "email"},
        },
        priv_pem,
        algorithm="ES256",
        headers={"kid": kid},
    )

    verifier = SupabaseJWTVerifier(
        jwks_url=_TEST_JWKS_URL,
        issuer=_TEST_ISSUER,
        audience=_TEST_AUDIENCE,
    )
    verifier._fetch_jwks_keys = lambda force_refresh=False: [jwk_dict]
    app.state.jwt_verifier = verifier
    return token, uid
