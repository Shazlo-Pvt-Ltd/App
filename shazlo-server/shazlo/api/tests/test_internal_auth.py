"""The signed internal API: who is let in, what a refusal looks like, and the rate limit."""

import logging
import time
from typing import Any

import pytest
from django.test import Client, RequestFactory

from shazlo.api.internal import auth
from shazlo.api.internal.errors import status_for
from shazlo.core.rate_limit import Rule
from shazlo.core.signing import sign

SECRET = "inbound-secret-0123456789-0123456789"
PING = "/internal/v1/ping"


@pytest.fixture(autouse=True)
def secret(settings: Any) -> None:
    settings.INTERNAL_HMAC_SECRET_INBOUND = SECRET
    settings.INTERNAL_HMAC_MAX_SKEW_SECONDS = 60


def signed_headers(
    body: bytes = b"",
    *,
    timestamp: int | None = None,
    secret: str = SECRET,
    service: str = "vendor",
    signature: str | None = None,
) -> dict[str, Any]:
    stamp = int(time.time()) if timestamp is None else timestamp
    return {
        "HTTP_X_SERVICE": service,
        "HTTP_X_TIMESTAMP": str(stamp),
        "HTTP_X_SIGNATURE": signature if signature is not None else sign(secret, stamp, body),
        "HTTP_X_REQUEST_ID": "req-1",
    }


def ping(client: Client, **headers: Any) -> Any:
    return client.get(PING, **headers)


# --- who is let in ----------------------------------------------------------------------------


def test_a_correctly_signed_call_is_let_in(client: Client) -> None:
    response = ping(client, **signed_headers())
    assert response.status_code == 200
    assert response.json() == {"service": "core"}


REFUSED = {
    "no signature headers at all": {},
    "a wrong signature": signed_headers(signature="0" * 64),
    "the wrong secret": signed_headers(secret="some-other-secret-0123456789-0123456789"),
    "a timestamp from an hour ago": signed_headers(timestamp=int(time.time()) - 3600),
    "a timestamp an hour ahead": signed_headers(timestamp=int(time.time()) + 3600),
    "a timestamp that is not a number": {**signed_headers(), "HTTP_X_TIMESTAMP": "yesterday"},
    "the wrong sender": signed_headers(service="core"),
    "no sender": {k: v for k, v in signed_headers().items() if k != "HTTP_X_SERVICE"},
}


@pytest.mark.parametrize("headers", REFUSED.values(), ids=REFUSED.keys())
def test_every_kind_of_bad_call_gets_the_same_refusal(
    client: Client, headers: dict[str, Any]
) -> None:
    """One answer for every reason, so a caller learns nothing about which check failed."""
    response = ping(client, **headers)
    assert response.status_code == 401
    assert response.json() == {"message": "Unauthenticated", "extra": {"code": "unauthenticated"}}


def test_with_no_secret_configured_nothing_gets_in(client: Client, settings: Any) -> None:
    settings.INTERNAL_HMAC_SECRET_INBOUND = ""
    forged = signed_headers(secret="")
    assert ping(client, **forged).status_code == 401


def test_the_other_directions_secret_does_not_open_this_door(client: Client, settings: Any) -> None:
    settings.INTERNAL_HMAC_SECRET_OUTBOUND = "outbound-secret-0123456789-0123456789"
    headers = signed_headers(secret="outbound-secret-0123456789-0123456789")
    assert ping(client, **headers).status_code == 401


def test_a_refusal_is_logged_with_its_reason_but_not_the_signature(
    client: Client, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.WARNING)
    ping(client, **signed_headers(timestamp=int(time.time()) - 3600, signature="abc123"))
    assert "internal call refused: stale" in caplog.text
    assert "abc123" not in caplog.text


@pytest.mark.parametrize("path", ["/internal/v1/docs", "/internal/v1/openapi.json"])
def test_the_internal_api_publishes_no_map_of_itself(client: Client, path: str) -> None:
    """Even a correctly signed caller finds no documentation page and no schema."""
    assert client.get(path, **signed_headers()).status_code == 404


# --- the signature covers the body ------------------------------------------------------------


def request_with(body: bytes, **headers: Any) -> Any:
    return RequestFactory().post(
        "/internal/v1/x", data=body, content_type="application/json", **headers
    )


def test_the_signature_is_checked_against_the_exact_bytes_received() -> None:
    body = b'{"order": 1}'
    caller = auth.InternalAuth()(request_with(body, **signed_headers(body)))
    assert caller is not None and caller.service == "vendor"


def test_a_body_changed_after_signing_is_refused() -> None:
    signed_for = b'{"order": 1}'
    request = request_with(b'{"order": 2}', **signed_headers(signed_for))
    with pytest.raises(auth.AuthenticationError):
        auth.InternalAuth()(request)


# --- the rate limit ---------------------------------------------------------------------------


@pytest.fixture
def tight_limit(monkeypatch: pytest.MonkeyPatch, rate_limits: Any) -> None:
    monkeypatch.setattr(auth, "RATE", Rule("internal_inbound_test", limit=3, window_seconds=60))


def test_too_many_signed_calls_are_slowed_down(client: Client, tight_limit: None) -> None:
    for _ in range(3):
        assert ping(client, **signed_headers()).status_code == 200
    response = ping(client, **signed_headers())
    assert response.status_code == 429
    assert response.json()["extra"]["code"] == "rate_limited"
    assert int(response["Retry-After"]) >= 1


def test_forged_calls_do_not_use_up_the_real_senders_budget(
    client: Client, tight_limit: None
) -> None:
    """Counting happens after the signature is verified: anyone who can reach the door must not
    be able to lock the real sender out by knocking."""
    for _ in range(10):
        assert ping(client, **signed_headers(signature="0" * 64)).status_code == 401
    for _ in range(3):
        assert ping(client, **signed_headers()).status_code == 200


# --- which error code gives which status ------------------------------------------------------


@pytest.mark.parametrize(
    ("code", "status"),
    [
        ("validation_error", 400),
        ("invalid_event", 400),
        ("unknown_event_type", 400),
        ("unauthenticated", 401),
        ("forbidden", 403),
        ("not_found", 404),
        ("invalid_transition", 409),
        ("stale_version", 409),
        ("below_reserved", 409),
        ("payment_pending", 409),
        ("vendor_not_approved", 409),
        ("idempotency_key_reused", 409),
        ("already_decided", 409),
        ("not_delivered", 409),
        ("amount_mismatch", 409),
        ("online_payment", 409),
        ("invalid_payment_state", 409),
        ("nothing_to_refund", 409),
        ("refund_too_large", 409),
        ("refund_not_pending", 409),
        ("conflict", 409),
        ("request_in_progress", 409),
        ("rate_limited", 429),
        ("some_code_nobody_mapped", 422),
        ("", 422),
    ],
)
def test_each_error_code_has_its_status(code: str, status: int) -> None:
    assert status_for(code) == status
