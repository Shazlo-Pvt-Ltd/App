"""The signed internal API: who is let in, what a refusal looks like, and the rate limit."""

import json
import logging
import time
from typing import Any

import pytest
from django.http import HttpRequest
from django.test import Client, RequestFactory

from shazlo.api.internal import auth
from shazlo.api.internal.errors import status_for
from shazlo.api.tests.internal_support import (
    ADMIN,
    CONTRACT,
    PREVIOUS_SECRET,
    SECRET,
    fresh_nonce,
    signed_headers,
)
from shazlo.core import signing
from shazlo.core.rate_limit import Rule

PING = "/internal/v1/ping"


@pytest.fixture(autouse=True)
def secret(settings: Any) -> None:
    settings.INTERNAL_HMAC_SECRET_INBOUND = SECRET
    settings.INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS = ""
    settings.INTERNAL_HMAC_MAX_SKEW_SECONDS = 60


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
    "no nonce": {k: v for k, v in signed_headers().items() if k != "HTTP_X_NONCE"},
    "a nonce that is too short": signed_headers(nonce="short"),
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


# --- the signature covers the whole request ---------------------------------------------------

ROUTE = "/internal/v1/orders/9b2f0c5e-6f43-4f5e-9a47-0d6f5f3b1c21/refund"
OTHER_ORDER = "/internal/v1/orders/0e5a4c1d-2b7f-4c3a-8d9e-1f2a3b4c5d6e/refund"
BODY = b'{"amount_paise": 100}'


def build(
    method: str, path: str, body: bytes, headers: dict[str, Any], query: str = ""
) -> HttpRequest:
    """A request as it arrives at the door, with these headers. Nothing is signed here."""
    target = f"{path}?{query}" if query else path
    return RequestFactory().generic(
        method, target, data=body, content_type="application/json", **headers
    )


def lets_in(request: HttpRequest) -> bool:
    try:
        auth.InternalAuth()(request)
    except auth.AuthenticationError:
        return False
    return True


def signed_refund(**changes: Any) -> dict[str, Any]:
    """The headers of a refund signed for exactly ROUTE and BODY, with an actor and a key."""
    return signed_headers(BODY, method="POST", path=ROUTE, actor=ADMIN, key="refund-1", **changes)


def test_the_signature_is_checked_against_the_exact_bytes_received() -> None:
    assert lets_in(build("POST", ROUTE, BODY, signed_refund()))


def test_a_body_changed_after_signing_is_refused() -> None:
    assert not lets_in(build("POST", ROUTE, b'{"amount_paise": 999}', signed_refund()))


# A captured request sent again somewhere else, with a nonce that was never used (the store of
# nonces is tested on its own), must be refused: it is only good for what it was signed for.
CHANGED: dict[str, dict[str, Any]] = {
    "another path": {"path": OTHER_ORDER},
    "another method": {"method": "PUT"},
    "a query added": {"query": "kind=inventory"},
    "another body": {"body": b"{}"},
    "another actor": {"headers": {"HTTP_X_ACTOR": "admin_user:" + "0" * 8 + "-" + "1" * 27}},
    "the actor removed": {"headers": {"HTTP_X_ACTOR": ""}},
    "another idempotency key": {"headers": {"HTTP_IDEMPOTENCY_KEY": "attacker-chosen"}},
    "the idempotency key removed": {"headers": {"HTTP_IDEMPOTENCY_KEY": ""}},
    "another timestamp": {"headers": {"HTTP_X_TIMESTAMP": str(int(time.time()) - 1)}},
    "another nonce": {"headers": {"HTTP_X_NONCE": "a-nonce-that-was-never-signed-0123"}},
}


@pytest.mark.parametrize("change", CHANGED.values(), ids=CHANGED.keys())
def test_a_captured_request_is_good_only_for_the_request_it_was_signed_for(
    change: dict[str, Any],
) -> None:
    headers = signed_refund(timestamp=int(time.time()) - 5)
    replay = build(
        change.get("method", "POST"),
        change.get("path", ROUTE),
        change.get("body", BODY),
        {**headers, **change.get("headers", {})},
        change.get("query", ""),
    )
    assert not lets_in(replay)


def test_the_query_may_be_written_in_any_order() -> None:
    path = "/internal/v1/versions"
    headers = signed_headers(
        b"", method="GET", path=path, query="kind=order&cursor=abc", nonce=fresh_nonce()
    )
    assert lets_in(build("GET", path, b"", headers, "cursor=abc&kind=order"))


def test_a_signature_for_a_health_check_cannot_become_a_command() -> None:
    """What a captured signed GET /ping buys on a POST route or on another read: nothing."""
    ping_headers = signed_headers(b"", method="GET", path=PING)
    assert not lets_in(build("POST", ROUTE, b"", {**ping_headers, "HTTP_X_ACTOR": ADMIN}))
    assert not lets_in(build("GET", "/internal/v1/versions", b"", ping_headers, "kind=order"))


def test_the_idempotency_key_is_signed_as_the_route_reads_it_trimmed() -> None:
    padded = signed_headers(BODY, method="POST", path=ROUTE, key="  k-1  ")
    assert lets_in(build("POST", ROUTE, BODY, padded))
    sent_padded = signed_headers(BODY, method="POST", path=ROUTE, key="k-1")
    sent_padded["HTTP_IDEMPOTENCY_KEY"] = "  k-1 "
    assert lets_in(build("POST", ROUTE, BODY, sent_padded))


def test_the_request_id_is_a_trace_id_not_signed_and_may_be_left_out() -> None:
    headers = signed_headers(BODY, method="POST", path=ROUTE)
    without = {k: v for k, v in headers.items() if k != "HTTP_X_REQUEST_ID"}
    assert lets_in(build("POST", ROUTE, BODY, without))
    other = {**signed_headers(BODY, method="POST", path=ROUTE), "HTTP_X_REQUEST_ID": "anything"}
    assert lets_in(build("POST", ROUTE, BODY, other))


# --- the shape of a nonce ---------------------------------------------------------------------


@pytest.mark.parametrize(
    "nonce", ["", "short", "a" * 65, "has a space in it 123456", "plus+and/slash=0123456789"]
)
def test_a_nonce_of_the_wrong_shape_is_refused_even_when_it_is_signed(nonce: str) -> None:
    headers = signed_headers(BODY, method="POST", path=ROUTE, nonce=nonce)
    assert not lets_in(build("POST", ROUTE, BODY, headers))


# --- rotating the secret ----------------------------------------------------------------------


def test_while_a_secret_is_being_retired_a_signature_made_with_either_is_accepted(
    settings: Any, caplog: pytest.LogCaptureFixture
) -> None:
    settings.INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS = PREVIOUS_SECRET
    caplog.set_level(logging.INFO)
    new = signed_headers(BODY, method="POST", path=ROUTE)
    old = signed_headers(BODY, method="POST", path=ROUTE, secret=PREVIOUS_SECRET)
    assert lets_in(build("POST", ROUTE, BODY, new))
    assert "previous secret" not in caplog.text
    assert lets_in(build("POST", ROUTE, BODY, old))
    assert "internal call signed with the previous secret" in caplog.text
    assert PREVIOUS_SECRET not in caplog.text


def test_a_secret_nobody_configured_is_refused_while_another_is_being_retired(
    settings: Any,
) -> None:
    settings.INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS = PREVIOUS_SECRET
    third = signed_headers(BODY, method="POST", path=ROUTE, secret="a-third-secret-0123456789-0123")
    assert not lets_in(build("POST", ROUTE, BODY, third))


def test_the_retired_secret_stops_working_the_moment_it_is_cleared() -> None:
    old = signed_headers(BODY, method="POST", path=ROUTE, secret=PREVIOUS_SECRET)
    assert not lets_in(build("POST", ROUTE, BODY, old))


def test_with_no_previous_secret_a_signature_made_with_an_empty_one_is_refused() -> None:
    forged = signed_headers(BODY, method="POST", path=ROUTE, secret="")
    assert not lets_in(build("POST", ROUTE, BODY, forged))


def test_the_previous_secret_alone_opens_nothing_when_the_current_one_is_missing(
    settings: Any,
) -> None:
    settings.INTERNAL_HMAC_SECRET_INBOUND = ""
    settings.INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS = PREVIOUS_SECRET
    old = signed_headers(BODY, method="POST", path=ROUTE, secret=PREVIOUS_SECRET)
    assert not lets_in(build("POST", ROUTE, BODY, old))


# --- the contract says what the door does -----------------------------------------------------


def contract_parameters() -> dict[str, dict[str, Any]]:
    spec = json.loads(CONTRACT.read_text(encoding="utf-8"))
    return dict(spec["components"]["parameters"])


def operations() -> list[dict[str, Any]]:
    spec = json.loads(CONTRACT.read_text(encoding="utf-8"))
    return [op for item in spec["paths"].values() for op in item.values()]


def names_on(operation: dict[str, Any]) -> set[str]:
    known = contract_parameters()
    return {
        known[p["$ref"].rsplit("/", 1)[1]]["name"] if "$ref" in p else p["name"]
        for p in operation["parameters"]
    }


def test_the_contract_makes_the_nonce_required_on_every_route_and_gives_its_shape() -> None:
    nonce = contract_parameters()["XNonce"]
    assert (nonce["name"], nonce["in"], nonce["required"]) == ("X-Nonce", "header", True)
    assert nonce["schema"]["pattern"] == f"^{signing.NONCE_PATTERN}$"
    assert all("X-Nonce" in names_on(operation) for operation in operations())


def test_the_contract_says_the_request_id_is_an_optional_trace_id() -> None:
    request_id = contract_parameters()["XRequestId"]
    assert request_id["required"] is False
    assert "not signed" in request_id["description"]
    assert all("X-Request-Id" in names_on(operation) for operation in operations())


def test_the_contract_names_the_signed_text() -> None:
    description = contract_parameters()["XSignature"]["description"]
    assert signing.SCHEME in description


def test_resend_is_described_as_a_command_with_an_actor_and_a_key() -> None:
    spec = json.loads(CONTRACT.read_text(encoding="utf-8"))
    names = names_on(spec["paths"]["/internal/v1/resend"]["post"])
    assert {"X-Actor", "Idempotency-Key"} <= names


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
        # The statuses docs/05-api-design.md section 2 names.
        ("validation_error", 422),
        ("not_found", 404),
        ("invalid_transition", 409),
        ("payment_pending", 409),
        ("idempotency_conflict", 409),
        ("vendor_not_approved", 403),
        ("rate_limited", 429),
        ("service_unavailable", 503),
        # The codes Core's services already use for what the design doc calls
        # version_conflict and stock_below_reserved.
        ("stale_version", 409),
        ("below_reserved", 409),
        # Codes the design doc does not list.
        ("invalid_event", 422),
        ("unknown_event_type", 422),
        ("unauthenticated", 401),
        ("forbidden", 403),
        ("already_decided", 409),
        ("not_delivered", 409),
        ("amount_mismatch", 409),
        ("online_payment", 409),
        ("invalid_payment_state", 409),
        ("nothing_to_refund", 409),
        ("refund_too_large", 409),
        ("refund_not_pending", 409),
        ("conflict", 409),
        # A code nobody mapped keeps the 400 the public API gives every business error.
        ("some_code_nobody_mapped", 400),
        ("", 400),
    ],
)
def test_each_error_code_has_its_status(code: str, status: int) -> None:
    assert status_for(code) == status


# --- a body larger than Django will read -------------------------------------------------------


@pytest.mark.parametrize("signed", [True, False])
def test_a_body_over_the_size_limit_is_refused_with_413_not_a_500(
    client: Client, settings: Any, signed: bool
) -> None:
    """Django refuses to read a body above DATA_UPLOAD_MAX_MEMORY_SIZE. The door reads the body to
    check the signature, so it has to turn that refusal into an answer: before this, anyone who
    could reach the door got a 500 (and a stack trace in DEBUG) from one oversized request, signed
    or not."""
    settings.DATA_UPLOAD_MAX_MEMORY_SIZE = 1000
    body = b"x" * 1001
    path = "/internal/v1/events"
    headers: dict[str, Any] = {"HTTP_X_SERVICE": "vendor"}
    if signed:
        headers = signed_headers(body, path=path)
    response = client.post(path, data=body, content_type="application/json", **headers)
    assert response.status_code == 413
    assert response.json() == {
        "message": "Request body too large",
        "extra": {"code": "payload_too_large"},
    }


def test_413_is_in_the_status_map() -> None:
    assert status_for("payload_too_large") == 413
