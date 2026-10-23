"""Issue and verify access tokens (PyJWT).

An access token is a short-lived (15 minutes) signed proof of "this request comes from
user X". Refresh tokens are different: they are random strings stored in the database
(see auth.services), so they can be revoked.

A token is only valid for Core: it carries the audience "core". The vendor-admin service
issues its own tokens with audience "vendor" and a different key, so a token from one
service is never accepted by the other (docs/architecture.md section 6).
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal, get_args

import jwt
from django.conf import settings

from shazlo.core.exceptions import ApplicationError

Role = Literal["guest", "customer"]

# A token missing any of these is rejected, even if the signature is valid.
REQUIRED_CLAIMS = ["iss", "aud", "sub", "role", "jti", "iat", "exp"]


class InvalidToken(ApplicationError):
    """The bearer token is malformed, tampered with, expired, or not meant for Core.

    The client only learns "expired" (so it can refresh) or "invalid" (so it must log in
    again), never which check failed.
    """

    def __init__(self, reason: str) -> None:
        super().__init__("Invalid or expired token", {"code": "unauthenticated", "reason": reason})


@dataclass(frozen=True)
class AccessClaims:
    user_id: uuid.UUID
    role: Role
    token_id: str
    expires_at: datetime


def issue_access_token(user_id: uuid.UUID, role: Role, *, now: datetime | None = None) -> str:
    """Sign a new access token. `now` exists so tests can issue an already-expired token."""
    issued_at = now or datetime.now(UTC)
    payload = {
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
        "sub": str(user_id),
        "role": role,
        "jti": uuid.uuid4().hex,  # unique id of this token
        "iat": issued_at,
        "exp": issued_at + settings.JWT_ACCESS_TTL,
    }
    return jwt.encode(
        payload,
        settings.JWT_SIGNING_KEY,
        algorithm=settings.JWT_ALGORITHM,
        headers={"kid": settings.JWT_KEY_ID},
    )


def decode_access_token(token: str) -> AccessClaims:
    """Verify signature, expiry, issuer and audience, and return the claims.

    Raises InvalidToken for anything wrong. The current key is tried first, then the
    previous keys, so a key can be rotated without logging everyone out.
    """
    keys = [settings.JWT_SIGNING_KEY, *settings.JWT_PREVIOUS_SIGNING_KEYS]
    payload: dict[str, object] | None = None
    for key in keys:
        try:
            payload = jwt.decode(
                token,
                key,
                algorithms=[settings.JWT_ALGORITHM],  # never trust the token's own "alg"
                audience=settings.JWT_AUDIENCE,
                issuer=settings.JWT_ISSUER,
                options={"require": REQUIRED_CLAIMS},
            )
            break
        except jwt.ExpiredSignatureError:
            # PyJWT checks the signature before the expiry, so this token was really ours.
            raise InvalidToken("expired") from None
        except jwt.InvalidSignatureError:
            continue  # maybe signed with one of the previous keys
        except jwt.InvalidTokenError:
            raise InvalidToken("invalid") from None
    if payload is None:
        raise InvalidToken("invalid")

    try:
        user_id = uuid.UUID(str(payload["sub"]))
    except ValueError:
        raise InvalidToken("invalid") from None
    role = payload["role"]
    if role not in get_args(Role):
        raise InvalidToken("invalid")
    return AccessClaims(
        user_id=user_id,
        role=role,  # type: ignore[arg-type]  # narrowed by the check above
        token_id=str(payload["jti"]),
        expires_at=datetime.fromtimestamp(float(payload["exp"]), UTC),  # type: ignore[arg-type]
    )
