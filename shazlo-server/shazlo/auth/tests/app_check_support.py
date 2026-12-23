"""Helpers for testing App Check verification without any network.

App Check tokens are signed by Google with keys published as a JWKS (not as certificates, like
ID tokens). We sign with the same test RSA keys as firebase_support and publish their public
halves in that format.
"""

import json
from datetime import UTC, datetime
from typing import Any

import jwt

from shazlo.auth.tests.firebase_support import private_key, public_key

PROJECT_NUMBER = "123456789012"
PROJECT_ID = "shazlo-test"
APP_ID = f"1:{PROJECT_NUMBER}:android:0a1b2c3d4e5f6a7b"
ISSUER = f"https://firebaseappcheck.googleapis.com/{PROJECT_NUMBER}"


def claims(
    *,
    project_number: str = PROJECT_NUMBER,
    app_id: str = APP_ID,
    issued_at: datetime | None = None,
    expires_in: int = 3600,
) -> dict[str, Any]:
    """What Google puts in an App Check token: the app as subject, both project names as the
    audience, and the project number in the issuer."""
    issued = issued_at or datetime.now(UTC)
    return {
        "iss": f"https://firebaseappcheck.googleapis.com/{project_number}",
        "aud": [f"projects/{project_number}", f"projects/{PROJECT_ID}"],
        "sub": app_id,
        "iat": int(issued.timestamp()),
        "exp": int(issued.timestamp()) + expires_in,
    }


def mint(
    *,
    kid: str | None = "app-check-kid-1",
    key_name: str = "default",
    typ: str | None = "JWT",
    overrides: dict[str, Any] | None = None,
    remove: tuple[str, ...] = (),
    **claim_options: Any,
) -> str:
    """Sign an App Check token the way Google does (RS256, typ JWT, a `kid`)."""
    body = claims(**claim_options)
    body.update(overrides or {})
    for name in remove:
        body.pop(name, None)
    headers: dict[str, Any] = {"typ": typ}
    if kid is not None:
        headers["kid"] = kid
    return jwt.encode(body, private_key(key_name), algorithm="RS256", headers=headers)


def jwk(kid: str = "app-check-kid-1", key_name: str = "default") -> dict[str, Any]:
    entry: dict[str, Any] = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(public_key(key_name)))
    entry.update({"kid": kid, "alg": "RS256", "use": "sig"})
    return entry


def jwks(*entries: dict[str, Any]) -> dict[str, Any]:
    """The document Google serves at the App Check JWKS URL."""
    return {"keys": list(entries) or [jwk()]}
