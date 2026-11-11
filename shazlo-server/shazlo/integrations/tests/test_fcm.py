"""The FCM client against a pretend FCM (httpx's mock transport): no network."""

import json
import logging
from typing import Any

import httpx
import pytest

from shazlo.integrations.fcm import (
    FcmRejected,
    FcmUnavailable,
    HttpFcmClient,
    LoggingFcmClient,
    PushMessage,
    SendResult,
    fcm_is_configured,
    get_fcm_client,
)

MESSAGE = PushMessage("Order placed", "We have your order SHZ-2026-000001.", {"kind": "placed"})


def client_with(handler: Any, token: Any = lambda: "access-token") -> HttpFcmClient:
    return HttpFcmClient("shazlo-test", token, transport=httpx.MockTransport(handler))


def test_a_message_is_posted_to_the_project_with_a_bearer_token() -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["method"], seen["url"] = request.method, str(request.url)
        seen["auth"], seen["body"] = request.headers["authorization"], json.loads(request.content)
        return httpx.Response(200, json={"name": "projects/shazlo-test/messages/1"})

    assert client_with(handler).send("device-token", MESSAGE) is SendResult.SENT

    assert seen["method"] == "POST"
    assert seen["url"] == "https://fcm.googleapis.com/v1/projects/shazlo-test/messages:send"
    assert seen["auth"] == "Bearer access-token"
    assert seen["body"] == {
        "message": {
            "token": "device-token",
            "notification": {
                "title": "Order placed",
                "body": "We have your order SHZ-2026-000001.",
            },
            "data": {"kind": "placed"},
            "android": {"priority": "high"},
        }
    }


UNREGISTERED = json.dumps(
    {
        "error": {
            "code": 404,
            "message": "Requested entity was not found.",
            "status": "NOT_FOUND",
            "details": [
                {
                    "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
                    "errorCode": "UNREGISTERED",
                }
            ],
        }
    }
)


@pytest.mark.parametrize(
    ("status", "body"),
    [
        (404, UNREGISTERED),  # what FCM sends for an app that was removed
        (400, '{"error": {"details": [{"errorCode": "UNREGISTERED"}]}}'),
    ],
)
def test_a_phone_that_is_gone_is_reported_so_its_token_can_be_forgotten(
    status: int, body: str
) -> None:
    client = client_with(lambda request: httpx.Response(status, text=body))
    assert client.send("t", MESSAGE) is SendResult.INVALID_TOKEN


@pytest.mark.parametrize(
    ("status", "body"),
    [
        # The project itself is not found (a wrong FIREBASE_PROJECT_ID).
        (404, '{"error": {"code": 404, "status": "NOT_FOUND"}}'),
        (404, ""),
        # The token belongs to another Firebase project (staging and production mixed up).
        (403, '{"error": {"details": [{"errorCode": "SENDER_ID_MISMATCH"}]}}'),
    ],
)
def test_a_misconfiguration_is_not_mistaken_for_a_phone_that_is_gone(
    status: int, body: str
) -> None:
    """Every 404 and SENDER_ID_MISMATCH used to count as a dead phone, so a wrong project id
    deleted the Device row of every person the system tried to notify."""
    client = client_with(lambda request: httpx.Response(status, text=body))
    with pytest.raises(FcmRejected):
        client.send("t", MESSAGE)


def test_a_refused_access_token_is_replaced_before_the_retry() -> None:
    """On a 401 the retry reused the same token (it was only refreshed when its clock said it
    had expired), so all six retries were refused the same way."""

    class Token:
        def __init__(self) -> None:
            self.current, self.invalidated = "token-1", 0

        def __call__(self) -> str:
            return self.current

        def invalidate(self) -> None:
            self.invalidated += 1
            self.current = f"token-{self.invalidated + 1}"

    token, seen = Token(), []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers["authorization"])
        return httpx.Response(401, json={"error": {"status": "UNAUTHENTICATED"}})

    client = client_with(handler, token=token)
    for _ in range(2):  # the first try and one retry
        with pytest.raises(FcmUnavailable):
            client.send("t", MESSAGE)
    assert seen == ["Bearer token-1", "Bearer token-2"]


@pytest.mark.parametrize("status", [401, 429, 500, 502, 503])
def test_trouble_that_may_pass_is_worth_retrying(status: int) -> None:
    client = client_with(lambda request: httpx.Response(status, text="try later"))
    with pytest.raises(FcmUnavailable):
        client.send("t", MESSAGE)


def test_a_timeout_or_a_dropped_connection_is_worth_retrying() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("slow")

    with pytest.raises(FcmUnavailable):
        client_with(handler).send("t", MESSAGE)


def test_a_failure_to_get_an_access_token_is_worth_retrying() -> None:
    def no_token() -> str:
        raise RuntimeError("the key file is unreadable")

    client = client_with(lambda request: httpx.Response(200), token=no_token)
    with pytest.raises(FcmUnavailable):
        client.send("t", MESSAGE)


def test_a_message_fcm_refuses_is_not_retried_and_the_phone_is_not_forgotten() -> None:
    client = client_with(
        lambda request: httpx.Response(400, json={"error": {"status": "INVALID_ARGUMENT"}})
    )
    with pytest.raises(FcmRejected):
        client.send("t", MESSAGE)


# --- when push is off, nothing is sent ----------------------------------------------------


def test_with_push_off_the_message_is_only_logged(
    settings: Any, caplog: pytest.LogCaptureFixture
) -> None:
    settings.USE_FCM = False
    client = get_fcm_client()
    assert isinstance(client, LoggingFcmClient)
    with caplog.at_level(logging.INFO):
        assert client.send("t", MESSAGE) is SendResult.SENT
    assert any("not sent" in r.getMessage() for r in caplog.records)


def test_push_is_configured_only_with_the_switch_the_project_and_the_key_file(
    settings: Any,
) -> None:
    settings.USE_FCM = True
    settings.FIREBASE_PROJECT_ID = "shazlo-test"
    settings.FIREBASE_SERVICE_ACCOUNT_FILE = "/secrets/key.json"
    assert fcm_is_configured()
    for name, empty in (
        ("USE_FCM", False),
        ("FIREBASE_PROJECT_ID", ""),
        ("FIREBASE_SERVICE_ACCOUNT_FILE", ""),
    ):
        original = getattr(settings, name)
        setattr(settings, name, empty)
        assert not fcm_is_configured(), name
        setattr(settings, name, original)
