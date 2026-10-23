"""Token tests. No database: tokens are pure signing and checking."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
import pytest
from django.conf import settings

from shazlo.auth.jwt import InvalidToken, decode_access_token, issue_access_token

USER_ID = uuid.UUID("11111111-1111-1111-1111-111111111111")
OTHER_KEY = "some-other-signing-key-0123456789-0123456789-0123456789"


def forge(**overrides: Any) -> str:
    """Sign a token with the real key but custom claims, to test one bad claim at a time."""
    now = datetime.now(UTC)
    claims: dict[str, Any] = {
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
        "sub": str(USER_ID),
        "role": "customer",
        "jti": uuid.uuid4().hex,
        "iat": now,
        "exp": now + timedelta(minutes=5),
    }
    claims.update(overrides)
    claims = {key: value for key, value in claims.items() if value is not None}
    return jwt.encode(claims, settings.JWT_SIGNING_KEY, algorithm="HS256")


def test_a_valid_token_round_trips() -> None:
    token = issue_access_token(USER_ID, "customer")
    claims = decode_access_token(token)
    assert claims.user_id == USER_ID
    assert claims.role == "customer"
    assert claims.expires_at > datetime.now(UTC)


def test_every_token_has_its_own_id() -> None:
    first = decode_access_token(issue_access_token(USER_ID, "guest"))
    second = decode_access_token(issue_access_token(USER_ID, "guest"))
    assert first.token_id != second.token_id


def test_the_header_names_the_key_and_the_audience_is_core() -> None:
    token = issue_access_token(USER_ID, "guest")
    assert jwt.get_unverified_header(token)["kid"] == settings.JWT_KEY_ID
    assert jwt.decode(token, options={"verify_signature": False})["aud"] == "core"


def test_the_lifetime_is_the_configured_access_ttl() -> None:
    claims = decode_access_token(issue_access_token(USER_ID, "guest"))
    remaining = claims.expires_at - datetime.now(UTC)
    assert timedelta(0) < remaining <= settings.JWT_ACCESS_TTL


def test_an_expired_token_is_reported_as_expired() -> None:
    long_ago = datetime.now(UTC) - settings.JWT_ACCESS_TTL - timedelta(minutes=1)
    token = issue_access_token(USER_ID, "customer", now=long_ago)
    with pytest.raises(InvalidToken) as error:
        decode_access_token(token)
    assert error.value.extra == {"code": "unauthenticated", "reason": "expired"}


def test_a_token_for_another_audience_is_refused() -> None:
    with pytest.raises(InvalidToken) as error:
        decode_access_token(forge(aud="vendor"))
    assert error.value.extra["reason"] == "invalid"


def test_a_token_from_another_issuer_is_refused() -> None:
    with pytest.raises(InvalidToken):
        decode_access_token(forge(iss="someone-else"))


@pytest.mark.parametrize("missing", ["iss", "aud", "sub", "role", "jti", "iat", "exp"])
def test_a_token_missing_a_required_claim_is_refused(missing: str) -> None:
    with pytest.raises(InvalidToken):
        decode_access_token(forge(**{missing: None}))


def test_a_subject_that_is_not_a_uuid_is_refused() -> None:
    with pytest.raises(InvalidToken):
        decode_access_token(forge(sub="not-a-uuid"))


def test_an_unknown_role_is_refused() -> None:
    with pytest.raises(InvalidToken):
        decode_access_token(forge(role="admin"))


def test_a_tampered_token_is_refused() -> None:
    header, payload, signature = issue_access_token(USER_ID, "guest").split(".")
    flipped = payload[:-2] + ("AA" if not payload.endswith("AA") else "BB")
    with pytest.raises(InvalidToken):
        decode_access_token(f"{header}.{flipped}.{signature}")


def test_a_token_signed_with_an_unknown_key_is_refused() -> None:
    now = datetime.now(UTC)
    token = jwt.encode(
        {
            "iss": settings.JWT_ISSUER,
            "aud": settings.JWT_AUDIENCE,
            "sub": str(USER_ID),
            "role": "customer",
            "jti": "x",
            "iat": now,
            "exp": now + timedelta(minutes=5),
        },
        OTHER_KEY,
        algorithm="HS256",
    )
    with pytest.raises(InvalidToken):
        decode_access_token(token)


def test_an_unsigned_token_with_alg_none_is_refused() -> None:
    now = datetime.now(UTC)
    token = jwt.encode(
        {
            "iss": settings.JWT_ISSUER,
            "aud": settings.JWT_AUDIENCE,
            "sub": str(USER_ID),
            "role": "customer",
            "jti": "x",
            "iat": now,
            "exp": now + timedelta(minutes=5),
        },
        key="",
        algorithm="none",
    )
    with pytest.raises(InvalidToken):
        decode_access_token(token)


@pytest.mark.parametrize("garbage", ["", "abc", "a.b.c", "Bearer abc", " "])
def test_garbage_is_refused(garbage: str) -> None:
    with pytest.raises(InvalidToken):
        decode_access_token(garbage)


def test_a_token_signed_with_a_previous_key_still_works_after_rotation(settings: Any) -> None:
    old_key = settings.JWT_SIGNING_KEY
    token = issue_access_token(USER_ID, "customer")  # signed with the old key
    settings.JWT_SIGNING_KEY = OTHER_KEY  # rotate: a new key is now current
    settings.JWT_PREVIOUS_SIGNING_KEYS = [old_key]
    assert decode_access_token(token).user_id == USER_ID


def test_a_token_signed_with_a_retired_key_stops_working(settings: Any) -> None:
    token = issue_access_token(USER_ID, "customer")
    settings.JWT_SIGNING_KEY = OTHER_KEY
    settings.JWT_PREVIOUS_SIGNING_KEYS = []  # the old key is no longer listed
    with pytest.raises(InvalidToken):
        decode_access_token(token)
