"""The rate limits on startSession, completeSignUp and accountDelete, through the real endpoint.

Firebase throttles its own sign-in and SMS calls; these guard what Firebase never sees.
"""

import logging
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import redis
from django.conf import settings
from django.test import Client

from shazlo.auth.rate_limits import (
    ACCOUNT_DELETE_PER_UID,
    COMPLETE_SIGN_UP_PER_UID,
    START_SESSION_PER_IP,
    START_SESSION_PER_UID,
)
from shazlo.auth.tests.firebase_support import FirebaseKit, new_uid
from shazlo.core import rate_limit
from shazlo.users.models import User

pytestmark = [
    pytest.mark.django_db,
    pytest.mark.usefixtures("rate_limits", "firebase"),
]

START = "mutation { startSession { id } }"
ME = "{ me { id } }"
SIGN_UP = "mutation ($input: CompleteSignUpInput!) { completeSignUp(input: $input) { id } }"
DELETE = "mutation { accountDelete }"
BLANK_CONSENT = {"input": {"termsVersion": "", "privacyVersion": "", "birthYear": 1995}}
GOOD_CONSENT = {
    "input": {
        "termsVersion": settings.LEGAL_TERMS_VERSION,
        "privacyVersion": settings.LEGAL_PRIVACY_VERSION,
        "birthYear": 1995,
    }
}


def call(
    client: Client,
    query: str,
    variables: dict[str, Any] | None = None,
    *,
    token: str | None = None,
    ip: str = "203.0.113.1",
    headers: dict[str, str] | None = None,
) -> dict[str, Any]:
    all_headers = dict(headers or {})
    if token:
        all_headers["Authorization"] = f"Bearer {token}"
    response = client.post(
        "/graphql",
        {"query": query, "variables": variables or {}},
        content_type="application/json",
        REMOTE_ADDR=ip,
        headers=all_headers,
    )
    body: dict[str, Any] = response.json()
    return body


def code_of(body: dict[str, Any]) -> str | None:
    errors = body.get("errors")
    return str(errors[0]["extensions"]["code"]) if errors else None


# --- startSession ---------------------------------------------------------------------


def test_start_session_is_limited_per_ip(client: Client, firebase: FirebaseKit) -> None:
    for _ in range(START_SESSION_PER_IP.limit):
        assert code_of(call(client, START, token=firebase.token())) is None
    refused = call(client, START, token=firebase.token())
    assert code_of(refused) == "rate_limited"
    assert refused["errors"][0]["extensions"]["extra"]["retry_after"] > 0
    assert User.objects.count() == START_SESSION_PER_IP.limit  # the refused call made no user


def test_another_ip_has_its_own_allowance(client: Client, firebase: FirebaseKit) -> None:
    for _ in range(START_SESSION_PER_IP.limit + 1):
        call(client, START, token=firebase.token())
    assert code_of(call(client, START, token=firebase.token(), ip="198.51.100.2")) is None


def test_one_person_cannot_start_sessions_in_a_tight_loop(
    client: Client, firebase: FirebaseKit
) -> None:
    token = firebase.token(uid=new_uid())
    for _ in range(START_SESSION_PER_UID.limit):
        assert code_of(call(client, START, token=token)) is None
    assert code_of(call(client, START, token=token)) == "rate_limited"
    # a different person on the same network is not affected
    assert code_of(call(client, START, token=firebase.token())) is None


def test_the_ip_limit_applies_before_the_token_is_even_looked_at(
    client: Client,
) -> None:
    for _ in range(START_SESSION_PER_IP.limit):
        assert code_of(call(client, START, token="garbage")) == "unauthenticated"
    assert code_of(call(client, START, token="garbage")) == "rate_limited"


# --- completeSignUp and accountDelete -------------------------------------------------


def test_complete_sign_up_is_limited_per_person_and_a_valid_request_is_stopped_too(
    client: Client, firebase: FirebaseKit
) -> None:
    uid = new_uid()
    call(client, START, token=firebase.token(uid=uid))
    token = firebase.phone_token(uid=uid)
    for _ in range(COMPLETE_SIGN_UP_PER_UID.limit):
        assert code_of(call(client, SIGN_UP, BLANK_CONSENT, token=token)) == "consent_required"
    assert code_of(call(client, SIGN_UP, GOOD_CONSENT, token=token)) == "rate_limited"
    assert User.objects.get(external_auth_id=uid).is_guest is True  # it never ran


def test_account_delete_is_limited_per_person(client: Client, firebase: FirebaseKit) -> None:
    uid = new_uid()
    call(client, START, token=firebase.token(uid=uid))
    stale = firebase.token(uid=uid, auth_time=datetime.now(UTC) - timedelta(hours=1))
    for _ in range(ACCOUNT_DELETE_PER_UID.limit):
        assert code_of(call(client, DELETE, token=stale)) == "sign_in_stale"
    fresh = firebase.token(uid=uid)
    assert code_of(call(client, DELETE, token=fresh)) == "rate_limited"
    assert User.objects.get(external_auth_id=uid).is_active is True


# --- which address is trusted ---------------------------------------------------------


def test_a_made_up_forwarded_header_does_not_dodge_the_limit_by_default(
    client: Client, firebase: FirebaseKit
) -> None:
    for number in range(START_SESSION_PER_IP.limit):
        call(
            client,
            START,
            token=firebase.token(),
            headers={"CF-Connecting-IP": f"198.51.100.{number}"},
        )
    body = call(client, START, token=firebase.token(), headers={"CF-Connecting-IP": "192.0.2.200"})
    assert code_of(body) == "rate_limited"


def test_the_configured_header_gives_each_real_client_its_own_allowance(
    client: Client, firebase: FirebaseKit, settings: Any
) -> None:
    settings.CLIENT_IP_HEADER = "CF-Connecting-IP"  # every request arrives from one proxy
    for _ in range(START_SESSION_PER_IP.limit + 1):
        call(
            client,
            START,
            token=firebase.token(),
            headers={"CF-Connecting-IP": "198.51.100.1"},
            ip="10.0.0.5",
        )
    other = call(
        client,
        START,
        token=firebase.token(),
        headers={"CF-Connecting-IP": "198.51.100.2"},
        ip="10.0.0.5",
    )
    assert code_of(other) is None


# --- what is not limited, and Redis trouble -------------------------------------------


def test_ordinary_reads_are_not_subject_to_these_limits(
    client: Client, firebase: FirebaseKit
) -> None:
    uid = new_uid()
    call(client, START, token=firebase.token(uid=uid))
    token = firebase.token(uid=uid)
    for _ in range(60):
        assert code_of(call(client, ME, token=token)) is None


def test_starting_a_session_still_works_when_redis_is_down_and_it_is_logged(
    client: Client,
    firebase: FirebaseKit,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    def broken(*args: Any, **kwargs: Any) -> Any:
        raise redis.ConnectionError("redis is down")

    monkeypatch.setattr(rate_limit, "state", broken)
    with caplog.at_level(logging.ERROR):
        assert code_of(call(client, START, token=firebase.token())) is None
    assert "rate limit store unavailable" in caplog.text
