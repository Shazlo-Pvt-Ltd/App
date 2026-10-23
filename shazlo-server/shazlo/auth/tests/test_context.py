import uuid
from datetime import UTC, datetime, timedelta

import pytest
from django.conf import settings

from shazlo.auth.context import authenticate_header
from shazlo.auth.jwt import issue_access_token

USER_ID = uuid.UUID("22222222-2222-2222-2222-222222222222")


def test_no_header_means_nobody_is_signed_in_and_no_error() -> None:
    for header in (None, ""):
        auth = authenticate_header(header)
        assert auth.claims is None
        assert auth.error is None


def test_a_valid_bearer_token_identifies_the_caller() -> None:
    token = issue_access_token(USER_ID, "customer")
    auth = authenticate_header(f"Bearer {token}")
    assert auth.error is None
    assert auth.claims is not None
    assert auth.claims.user_id == USER_ID
    assert auth.claims.role == "customer"


def test_the_scheme_is_case_insensitive() -> None:
    token = issue_access_token(USER_ID, "guest")
    assert authenticate_header(f"bearer {token}").claims is not None


@pytest.mark.parametrize("header", ["Basic abc", "Bearer", "Bearer ", "Token abc", "abc"])
def test_a_malformed_header_is_remembered_as_an_error_not_raised(header: str) -> None:
    auth = authenticate_header(header)
    assert auth.claims is None
    assert auth.error is not None
    assert auth.error.extra["reason"] == "invalid"


def test_a_garbage_token_is_remembered_as_invalid() -> None:
    auth = authenticate_header("Bearer not.a.token")
    assert auth.claims is None
    assert auth.error is not None
    assert auth.error.extra["reason"] == "invalid"


def test_an_expired_token_is_remembered_as_expired() -> None:
    long_ago = datetime.now(UTC) - settings.JWT_ACCESS_TTL - timedelta(minutes=1)
    token = issue_access_token(USER_ID, "customer", now=long_ago)
    auth = authenticate_header(f"Bearer {token}")
    assert auth.claims is None
    assert auth.error is not None
    assert auth.error.extra["reason"] == "expired"
