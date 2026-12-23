"""Fixtures for the API tests that call the internal (service to service) routes."""

from collections.abc import Callable
from typing import Any

import pytest
from django.test import Client

from shazlo.api.tests.internal_support import (
    PUBLISHING_KEY_ID,
    PUBLISHING_SECRET,
    SECRET,
    sign_on_send,
)


@pytest.fixture(autouse=True)
def _sign_requests_when_they_are_sent(monkeypatch: pytest.MonkeyPatch) -> None:
    """Let `signed_headers(body)`, which does not know the path, still make a valid call: the
    signature is made when the client sends, over the request as it really is. A signature given
    explicitly, or made by a helper that knows the path, is sent exactly as it is."""
    original: Callable[..., Any] = Client.request

    def request(self: Client, **environ: Any) -> Any:
        return original(self, **sign_on_send(environ))

    monkeypatch.setattr(Client, "request", request)


@pytest.fixture
def internal_secret(settings: Any) -> None:
    """The secrets the vendor-admin service signs with, as Core is configured to expect them: the
    command secret, and the publishing key its events are signed with."""
    settings.INTERNAL_HMAC_SECRET_INBOUND = SECRET
    settings.INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS = ""
    settings.INTERNAL_HMAC_MAX_SKEW_SECONDS = 60
    settings.VENDOR_PUBLISHING_KEYS = {PUBLISHING_KEY_ID: PUBLISHING_SECRET}
