"""The vendor-admin client against a pretend receiver (httpx's mock transport): no network."""

import json
import time
import uuid
from typing import Any

import httpx
import pytest

from shazlo.core import signing
from shazlo.integrations.vendor_admin import EVENTS_PATH, MAX_ANSWER_BYTES, VendorAdmin

SECRET = "outbound-secret-0123456789-0123456789"
BASE = "http://vendor:8001"
ENVELOPE: dict[str, Any] = {
    "event_id": str(uuid.uuid4()),
    "type": "customer.deleted",
    "version": 1,
    "occurred_at": "2026-12-13T10:00:00+00:00",
    "producer": "core",
    "payload": {"customer_id": str(uuid.uuid4()), "note": "Dhruv's café"},
}


def client_with(handler: Any, secret: str = SECRET, base: str = BASE) -> VendorAdmin:
    return VendorAdmin(
        base, secret, timeout=3.0, http=httpx.Client(transport=httpx.MockTransport(handler))
    )


def answering(status: int, body: Any = None, seen: list[httpx.Request] | None = None) -> Any:
    def handler(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        return httpx.Response(status, json=body)

    return handler


def received(request: httpx.Request) -> signing.SignedRequest:
    """What the receiver would rebuild from the request it got."""
    return signing.SignedRequest(
        method=request.method,
        path=request.url.path,
        query=request.url.query.decode(),
        body=request.content,
        service=request.headers["X-Service"],
        actor=request.headers.get("X-Actor", ""),
        idempotency_key=request.headers.get("Idempotency-Key", ""),
        nonce=request.headers["X-Nonce"],
    )


def test_an_event_is_posted_to_the_receivers_events_route_as_json() -> None:
    seen: list[httpx.Request] = []
    client_with(answering(200, {"status": "accepted"}, seen)).send_event(ENVELOPE)
    (request,) = seen
    assert request.method == "POST"
    assert str(request.url) == BASE + EVENTS_PATH
    assert request.headers["Content-Type"] == "application/json"
    assert json.loads(request.content) == ENVELOPE


def test_the_call_is_signed_so_the_receiver_can_verify_it() -> None:
    seen: list[httpx.Request] = []
    client_with(answering(200, {"status": "accepted"}, seen)).send_event(ENVELOPE)
    (request,) = seen
    assert request.headers["X-Service"] == "core"
    verdict = signing.verify(
        SECRET,
        request.headers["X-Timestamp"],
        request.headers["X-Signature"],
        received(request),
        now=int(time.time()),
        max_skew_seconds=60,
    )
    assert verdict is signing.Verdict.OK


def test_a_signature_made_with_another_secret_does_not_verify() -> None:
    seen: list[httpx.Request] = []
    client_with(answering(200, {"status": "accepted"}, seen), secret="x" * 40).send_event(ENVELOPE)
    (request,) = seen
    verdict = signing.verify(
        SECRET,
        request.headers["X-Timestamp"],
        request.headers["X-Signature"],
        received(request),
        now=int(time.time()),
        max_skew_seconds=60,
    )
    assert verdict is signing.Verdict.BAD_SIGNATURE


def test_every_call_has_its_own_nonce_and_carries_the_event_id_as_its_trace() -> None:
    seen: list[httpx.Request] = []
    client = client_with(answering(200, {"status": "accepted"}, seen))
    client.send_event(ENVELOPE)
    client.send_event(ENVELOPE)
    first, second = seen
    assert first.headers["X-Nonce"] != second.headers["X-Nonce"]
    assert first.headers["X-Request-Id"] == ENVELOPE["event_id"]


def test_a_base_address_with_a_path_signs_the_path_the_receiver_sees() -> None:
    seen: list[httpx.Request] = []
    client_with(
        answering(200, {"status": "accepted"}, seen), base="https://example.test/vendor/"
    ).send_event(ENVELOPE)
    (request,) = seen
    assert request.url.path == "/vendor" + EVENTS_PATH
    verdict = signing.verify(
        SECRET,
        request.headers["X-Timestamp"],
        request.headers["X-Signature"],
        received(request),
        now=int(time.time()),
        max_skew_seconds=60,
    )
    assert verdict is signing.Verdict.OK


def test_the_answer_is_returned_with_its_status_and_json() -> None:
    answer = client_with(answering(409, {"extra": {"code": "idempotency_conflict"}})).send_event(
        ENVELOPE
    )
    assert answer.status_code == 409
    assert answer.body == {"extra": {"code": "idempotency_conflict"}}


def test_an_answer_that_is_not_json_has_its_status_and_no_body() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(502, text="<html>Bad gateway</html>")

    answer = client_with(handler).send_event(ENVELOPE)
    assert (answer.status_code, answer.body) == (502, None)


def test_an_answer_too_large_to_be_the_receivers_is_not_read() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        # Valid JSON, and the receiver's answer, but too large to be read.
        return httpx.Response(200, json={"status": "accepted", "x": "a" * MAX_ANSWER_BYTES})

    answer = client_with(handler).send_event(ENVELOPE)
    assert (answer.status_code, answer.body) == (200, None)


def test_a_redirect_is_not_followed() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(302, headers={"Location": "https://elsewhere.example.test/"})

    answer = client_with(handler).send_event(ENVELOPE)
    assert answer.status_code == 302
    assert len(seen) == 1


@pytest.mark.parametrize(
    "error",
    [httpx.ConnectError("refused"), httpx.ReadTimeout("slow"), httpx.RemoteProtocolError("x")],
)
def test_no_answer_is_reported_with_the_reason_and_no_status(error: Exception) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise error

    answer = client_with(handler).send_event(ENVELOPE)
    assert answer.status_code is None
    assert answer.body is None
    assert type(error).__name__ in answer.error


def test_with_no_secret_nothing_is_sent() -> None:
    """An unsigned call would be refused anyway; sending it would only tell the network what an
    event looks like."""
    seen: list[httpx.Request] = []
    answer = client_with(answering(200, {"status": "accepted"}, seen), secret="").send_event(
        ENVELOPE
    )
    assert seen == []
    assert answer.status_code is None
    assert "secret" in answer.error


def test_a_malformed_base_address_is_reported_not_raised() -> None:
    answer = client_with(answering(200, {"status": "accepted"}), base="::nope").send_event(ENVELOPE)
    assert answer.status_code is None
    assert "VENDOR_ADMIN_BASE_URL" in answer.error
