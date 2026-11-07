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


@pytest.mark.parametrize(
    ("status", "body"),
    [
        (404, '{"error": {"status": "NOT_FOUND"}}'),
        (404, ""),
        (400, '{"error": {"details": [{"errorCode": "UNREGISTERED"}]}}'),
        (403, '{"error": {"details": [{"errorCode": "SENDER_ID_MISMATCH"}]}}'),
    ],
)
def test_a_phone_that_is_gone_is_reported_so_its_token_can_be_forgotten(
    status: int, body: str
) -> None:
    client = client_with(lambda request: httpx.Response(status, text=body))
    assert client.send("t", MESSAGE) is SendResult.INVALID_TOKEN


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
