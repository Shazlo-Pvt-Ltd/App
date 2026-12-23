"""Who is calling, resolved from a Firebase ID token. This is the request hot path.

Per request: verify the token in memory (no I/O), look up two small Redis keys, and only on a
cache miss ask Postgres (docs/auth-firebase-design.md sections 2 and 5):

    token ---> verify ---> revocation floor? ---> identity cache ---> (miss) Postgres

Redis trouble never takes the app down: the identity cache falls back to Postgres, and the
revocation check lets ordinary requests through with an error log. Sensitive operations ask
for `strict=True` and are refused instead, so a Redis outage cannot be used to slip a
revoked token through where it matters.
"""

import json
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, cast

import redis
import structlog
from asgiref.sync import sync_to_async
from django.conf import settings

from shazlo.auth.firebase import get_verifier
from shazlo.auth.identity import AuthUnavailable, InvalidToken, VerifiedIdentity
from shazlo.core.exceptions import ApplicationError
from shazlo.core.redis import cache_, state
from shazlo.users.selectors import user_get_by_external_id

# structlog, not logging: production's JSON formatter drops stdlib `extra=` fields.
logger = structlog.get_logger(__name__)

Role = Literal["guest", "customer"]


@dataclass(frozen=True)
class Principal:
    user_id: uuid.UUID  # the Core user
    role: Role
    identity: VerifiedIdentity  # what the provider proved about this request


def _identity_key(uid: str) -> str:
    return f"auth:id:{uid}"


def _floor_key(uid: str) -> str:
    return f"auth:floor:{uid}"


# --- the revocation floor -------------------------------------------------------------


def revoke_tokens_issued_before_now(uid: str) -> None:
    """From now on, refuse any token issued earlier than this moment for this person.

    Used when an account is deleted or blocked, so their still-valid token (up to an hour)
    stops working at once without asking Firebase. Best effort: the row itself is already
    inactive, so a failure here is logged, not raised."""
    try:
        state().set(
            _floor_key(uid),
            str(int(time.time()) + 1),  # token times are whole seconds, so round up
            ex=settings.AUTH_REVOCATION_FLOOR_SECONDS,
        )
    except redis.RedisError:
        logger.error("could not record a revocation floor", exc_info=True)


def _verify_checked_against_floor(token: str, *, strict: bool) -> VerifiedIdentity:
    identity = get_verifier().verify(token)
    try:
        floor = cast("bytes | None", state().get(_floor_key(identity.uid)))
    except redis.RedisError:
        if strict:
            raise AuthUnavailable from None
        logger.error("revocation store unavailable, token not checked against it", exc_info=True)
        return identity
    if floor is None:
        return identity
    try:
        revoked_before = float(floor)
    except ValueError:
        # Our code never writes this. If it is damaged, refuse rather than guess.
        logger.error("damaged revocation floor, refusing the token", uid=identity.uid)
        raise InvalidToken("revoked") from None
    if identity.issued_at.timestamp() < revoked_before:
        raise InvalidToken("revoked")
    return identity


# --- the identity cache ---------------------------------------------------------------


def forget_identity(uid: str) -> None:
    """Drop the cached answer, after a role change or deletion. Best effort."""
    try:
        cache_().delete(_identity_key(uid))
    except redis.RedisError:
        logger.error("could not drop a cached identity", exc_info=True)


def _cached_record(uid: str) -> dict[str, Any] | None:
    try:
        raw = cast("bytes | None", cache_().get(_identity_key(uid)))
    except redis.RedisError:
        logger.warning("identity cache unavailable, asking Postgres", exc_info=True)
        return None
    if raw is None:
        return None
    try:
        record = json.loads(raw)
        uuid.UUID(record["user_id"])
        if record["role"] not in ("guest", "customer"):
            raise ValueError("unknown role")
    except (ValueError, KeyError, TypeError):
        return None  # a damaged entry is just a miss
    return cast("dict[str, Any]", record)


def _load_record_from_database(uid: str) -> dict[str, Any]:
    user = user_get_by_external_id(uid)
    if user is None:
        raise InvalidToken("no_account")  # a valid token, but startSession has not run
    if not user.is_active or user.deleted_at is not None:
        raise InvalidToken("account_deleted")
    record = {"user_id": str(user.id), "role": "guest" if user.is_guest else "customer"}
    try:
        cache_().set(
            _identity_key(uid), json.dumps(record), ex=settings.AUTH_IDENTITY_CACHE_SECONDS
        )
    except redis.RedisError:
        logger.warning("could not fill the identity cache", exc_info=True)
    return record


# --- putting it together --------------------------------------------------------------


def _verify_and_lookup(token: str, strict: bool) -> tuple[VerifiedIdentity, dict[str, Any] | None]:
    """Everything that needs no database. It runs in a worker thread so it never blocks the
    event loop and requests do not queue behind each other."""
    identity = _verify_checked_against_floor(token, strict=strict)
    return identity, _cached_record(identity.uid)


async def verify_identity(token: str, *, strict: bool = False) -> VerifiedIdentity:
    """Who the token proves, without needing a Core user yet (used by startSession)."""
    return await sync_to_async(_verify_checked_against_floor, thread_sensitive=False)(
        token, strict=strict
    )


async def resolve_principal(token: str, *, strict: bool = False) -> Principal:
    """Token to the Core user making the request. Raises InvalidToken or AuthUnavailable."""
    identity, record = await sync_to_async(_verify_and_lookup, thread_sensitive=False)(
        token, strict
    )
    if record is None:
        # The database runs in the shared database thread, like every other ORM call.
        record = await sync_to_async(_load_record_from_database)(identity.uid)
    return Principal(
        user_id=uuid.UUID(record["user_id"]),
        role=cast(Role, record["role"]),
        identity=identity,
    )


def require_recent_sign_in(identity: VerifiedIdentity) -> None:
    """Sensitive actions need a sign-in made just now, so an old stolen token cannot do them."""
    age = (datetime.now(UTC) - identity.auth_time).total_seconds()
    if age > settings.FIREBASE_MAX_SIGN_IN_AGE_SECONDS:
        raise ApplicationError("Please sign in again to do this", {"code": "sign_in_stale"})
