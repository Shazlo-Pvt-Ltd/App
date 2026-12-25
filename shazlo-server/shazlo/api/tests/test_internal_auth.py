"""The signed internal API: who is let in, what a refusal looks like, and the rate limit.

Commands use Core's own signing; the vendor portal's publishing events (POST /events) use the
portal's, which has its own section at the end."""

import json
import logging
import time
from collections.abc import Callable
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
    PUBLISHING_KEY_ID,
    PUBLISHING_SECRET,
    SECRET,
    fresh_nonce,
    post_published,
    published_headers,
    signed_headers,
)
from shazlo.catalog.tests.test_events import VENDOR_ID, WHEN, envelope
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


# Built when each test runs, not at import: "an hour ahead" made at import is inside the allowed
# skew by the time a slow run reaches it.
REFUSED: dict[str, Callable[[], dict[str, Any]]] = {
    "no signature headers at all": dict,
    "a wrong signature": lambda: signed_headers(signature="0" * 64),
    "the wrong secret": lambda: signed_headers(secret="some-other-secret-0123456789-0123456789"),
    "a timestamp from an hour ago": lambda: signed_headers(timestamp=int(time.time()) - 3600),
    "a timestamp an hour ahead": lambda: signed_headers(timestamp=int(time.time()) + 3600),
    "a timestamp that is not a number": lambda: {
        **signed_headers(),
        "HTTP_X_TIMESTAMP": "yesterday",
    },
    "the wrong sender": lambda: signed_headers(service="core"),
    "no sender": lambda: {k: v for k, v in signed_headers().items() if k != "HTTP_X_SERVICE"},
    "no nonce": lambda: {k: v for k, v in signed_headers().items() if k != "HTTP_X_NONCE"},
    "a nonce that is too short": lambda: signed_headers(nonce="short"),
}


@pytest.mark.parametrize("headers", REFUSED.values(), ids=REFUSED.keys())
def test_every_kind_of_bad_call_gets_the_same_refusal(
    client: Client, headers: Callable[[], dict[str, Any]]
) -> None:
    """One answer for every reason, so a caller learns nothing about which check failed."""
    response = ping(client, **headers())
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
    # Relative to when the test signs, so it stays fresh and is refused for the signature alone.
    "another timestamp": {"seconds_later": 4},
    "another nonce": {"headers": {"HTTP_X_NONCE": "a-nonce-that-was-never-signed-0123"}},
}


@pytest.mark.parametrize("change", CHANGED.values(), ids=CHANGED.keys())
def test_a_captured_request_is_good_only_for_the_request_it_was_signed_for(
    change: dict[str, Any],
) -> None:
    signed_at = int(time.time()) - 5
    headers = signed_refund(timestamp=signed_at)
    if "seconds_later" in change:
        headers["HTTP_X_TIMESTAMP"] = str(signed_at + change["seconds_later"])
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
    """Every route signed Core's way: all of them but the publishing events, which the vendor
    portal signs its own way (see the publishing section below)."""
    spec = json.loads(CONTRACT.read_text(encoding="utf-8"))
    return [
        op
        for path, item in spec["paths"].items()
        if path != "/internal/v1/events"
        for op in item.values()
    ]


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


def test_the_contract_describes_the_events_route_with_the_publishing_headers() -> None:
    spec = json.loads(CONTRACT.read_text(encoding="utf-8"))
    names = names_on(spec["paths"]["/internal/v1/events"]["post"])
    assert {"X-Shazlo-Key-Id", "X-Shazlo-Timestamp", "X-Shazlo-Signature"} <= names
    assert "Idempotency-Key" in names
    assert not {"X-Service", "X-Nonce", "X-Signature"} & names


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

TOO_LARGE = {"message": "Request body too large", "extra": {"code": "payload_too_large"}}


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
    headers: dict[str, Any] = {"HTTP_X_SERVICE": "vendor"}
    if signed:
        headers = signed_headers(body, method="POST", path=ROUTE, actor=ADMIN, key="refund-1")
    response = client.post(ROUTE, data=body, content_type="application/json", **headers)
    assert response.status_code == 413
    assert response.json() == TOO_LARGE


def test_413_is_in_the_status_map() -> None:
    assert status_for("payload_too_large") == 413


# --- the publishing door: the vendor portal's own signing ----------------------------------------
#
# POST /events is signed the vendor portal's way (contracts/publishing): X-Shazlo-Key-Id,
# X-Shazlo-Timestamp and X-Shazlo-Signature, `v2=` over the method, path, query and body.

EVENTS = "/internal/v1/events"
UNAUTHENTICATED = {"message": "Unauthenticated", "extra": {"code": "unauthenticated"}}


@pytest.fixture
def publishing(internal_secret: None) -> None:
    """The publishing key Core expects (set by `internal_secret`)."""


def an_event() -> dict[str, Any]:
    payload = {"vendor_id": str(VENDOR_ID), "status": "suspended", "changed_at": WHEN}
    return envelope(payload, "vendor.status_changed")


def send_event(client: Client, event: dict[str, Any], headers: dict[str, Any]) -> Any:
    body = json.dumps(event).encode()
    return client.post(EVENTS, data=body, content_type="application/json", **headers)


@pytest.mark.django_db
def test_a_correctly_signed_event_is_let_in(client: Client, publishing: None) -> None:
    response = post_published(client, an_event())
    assert response.status_code == 200, response.content


def _bad_publishing_headers(body: bytes, event_id: str) -> dict[str, dict[str, Any]]:
    good = published_headers(body, event_id=event_id)
    now = int(time.time())

    def without(name: str) -> dict[str, Any]:
        return {k: v for k, v in good.items() if k != name}

    return {
        "no signature headers at all": {"HTTP_IDEMPOTENCY_KEY": event_id},
        "no key id": without("HTTP_X_SHAZLO_KEY_ID"),
        "no timestamp": without("HTTP_X_SHAZLO_TIMESTAMP"),
        "no signature": without("HTTP_X_SHAZLO_SIGNATURE"),
        "a key id nobody configured": published_headers(body, event_id=event_id, key_id="k9"),
        "the wrong secret": published_headers(
            body, event_id=event_id, secret="some-other-secret-0123456789-0123456789"
        ),
        "Core's command secret": published_headers(body, event_id=event_id, secret=SECRET),
        "a timestamp 61 seconds old": published_headers(
            body, event_id=event_id, timestamp=now - 61
        ),
        "a timestamp an hour ahead": published_headers(
            body, event_id=event_id, timestamp=now + 3600
        ),
        "a timestamp that is not a number": {**good, "HTTP_X_SHAZLO_TIMESTAMP": "yesterday"},
        "a signature without its scheme": {
            **good,
            "HTTP_X_SHAZLO_SIGNATURE": good["HTTP_X_SHAZLO_SIGNATURE"].removeprefix("v2="),
        },
        "a wrong signature": {**good, "HTTP_X_SHAZLO_SIGNATURE": "v2=" + "0" * 64},
        "signed for another path": published_headers(
            body, event_id=event_id, path="/internal/v1/versions"
        ),
        "signed for another method": published_headers(body, event_id=event_id, method="GET"),
        "signed for another query": published_headers(body, event_id=event_id, query="a=1"),
        "Core's own command signing": {
            **signed_headers(body, method="POST", path=EVENTS),
            "HTTP_IDEMPOTENCY_KEY": event_id,
        },
    }


EVENT = an_event()
# Only the names are taken at import. The headers are signed when each test runs: "an hour ahead"
# signed at import is inside the 60-second window by the time a slow run reaches it.
BAD_PUBLISHING = list(_bad_publishing_headers(b"{}", "names-only"))


@pytest.mark.django_db
@pytest.mark.parametrize("case", BAD_PUBLISHING)
def test_every_kind_of_badly_signed_event_gets_the_same_refusal(
    client: Client, publishing: None, case: str
) -> None:
    event = an_event()
    headers = _bad_publishing_headers(json.dumps(event).encode(), event["event_id"])[case]
    response = send_event(client, event, headers)
    assert response.status_code == 401
    assert response.json() == UNAUTHENTICATED


@pytest.mark.django_db
def test_a_timestamp_inside_the_window_is_let_in(client: Client, publishing: None) -> None:
    event = an_event()
    body = json.dumps(event).encode()
    headers = published_headers(body, event_id=event["event_id"], timestamp=int(time.time()) - 55)
    assert send_event(client, event, headers).status_code == 200


@pytest.mark.django_db
def test_an_event_body_changed_after_signing_is_refused(client: Client, publishing: None) -> None:
    event = an_event()
    signed_for = json.dumps(event).encode()
    sent = signed_for.replace(b"suspended", b"approved")
    headers = published_headers(signed_for, event_id=event["event_id"])
    response = client.post(EVENTS, data=sent, content_type="application/json", **headers)
    assert response.status_code == 401


@pytest.mark.django_db
def test_either_of_two_active_keys_is_let_in_during_a_rotation(
    client: Client, settings: Any, publishing: None
) -> None:
    settings.VENDOR_PUBLISHING_KEYS = {
        PUBLISHING_KEY_ID: PUBLISHING_SECRET,
        "k2": "second-publishing-secret-0123456789-01",
    }
    old, new = an_event(), an_event()
    assert post_published(client, old).status_code == 200
    second = post_published(
        client, new, key_id="k2", secret="second-publishing-secret-0123456789-01"
    )
    assert second.status_code == 200
    # each key opens only with its own secret
    crossed = post_published(client, an_event(), key_id="k2", secret=PUBLISHING_SECRET)
    assert crossed.status_code == 401


def test_with_no_publishing_key_configured_no_event_gets_in(client: Client, settings: Any) -> None:
    settings.VENDOR_PUBLISHING_KEYS = {}
    response = post_published(client, an_event(), secret="")
    assert response.status_code == 401


def test_a_refused_event_is_logged_with_its_reason_but_not_the_signature(
    client: Client, publishing: None, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.WARNING)
    event = an_event()
    body = json.dumps(event).encode()
    signature = "v2=" + "ab" * 32
    headers = published_headers(
        body, event_id=event["event_id"], timestamp=int(time.time()) - 3600, signature=signature
    )
    send_event(client, event, headers)
    assert "internal call refused: stale_timestamp" in caplog.text
    assert signature not in caplog.text


@pytest.mark.parametrize("signed", [True, False])
def test_an_event_body_over_256_kb_is_refused_with_413_before_the_signature_is_checked(
    client: Client, settings: Any, publishing: None, signed: bool
) -> None:
    """The contract's limit. A forged oversized body gets 413, not 401: the size is looked at
    first, so no HMAC is ever worked out over a body Core would refuse anyway."""
    body = b"x" * (settings.VENDOR_PUBLISHING_MAX_BODY_BYTES + 1)
    headers = (
        published_headers(body, event_id=str(EVENT["event_id"]))
        if signed
        else {"HTTP_X_SHAZLO_SIGNATURE": "v2=" + "0" * 64}
    )
    response = client.post(EVENTS, data=body, content_type="application/json", **headers)
    assert response.status_code == 413
    assert response.json() == TOO_LARGE


@pytest.fixture
def tight_publishing_limit(monkeypatch: pytest.MonkeyPatch, rate_limits: Any) -> None:
    rule = Rule("internal_publishing_test", limit=3, window_seconds=60)
    monkeypatch.setattr(auth, "PUBLISHING_RATE", rule)


@pytest.mark.django_db
def test_too_many_signed_events_are_slowed_down_per_key(
    client: Client, settings: Any, publishing: None, tight_publishing_limit: None
) -> None:
    second_secret = "second-publishing-secret-0123456789-01"
    settings.VENDOR_PUBLISHING_KEYS = {PUBLISHING_KEY_ID: PUBLISHING_SECRET, "k2": second_secret}
    event = an_event()  # the same event again is a harmless duplicate
    for _ in range(3):
        assert post_published(client, event).status_code == 200
    response = post_published(client, event)
    assert response.status_code == 429
    assert response.json()["extra"]["code"] == "rate_limited"
    assert int(response["Retry-After"]) >= 1
    # the budget is per key: the other active key is not slowed down
    assert post_published(client, event, key_id="k2", secret=second_secret).status_code == 200


@pytest.mark.django_db
def test_forged_events_do_not_use_up_the_real_senders_budget(
    client: Client, publishing: None, tight_publishing_limit: None
) -> None:
    event = an_event()
    for _ in range(10):
        assert (
            post_published(client, event, secret="forged-secret-0123456789-0123456789").status_code
            == 401
        )
    for _ in range(3):
        assert post_published(client, event).status_code == 200
