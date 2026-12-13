"""The vendor-admin service, as Core calls it: one signed POST per event.

Core sends its events (order.placed and the rest, contracts/events/) to `POST /internal/v1/events`
on the vendor-admin service, signed Core's way (docs/05-api-design.md 8.1 and 8.3) with
INTERNAL_HMAC_SECRET_OUTBOUND and `X-Service: core`. This module only sends and reports the
answer; shazlo/orders/delivery.py decides what the answer means, and shazlo/orders/publisher.py
when to send.
"""

import json
import secrets
import time
from dataclasses import dataclass
from typing import Any

import httpx
from django.conf import settings

from shazlo.core import signing

EVENTS_PATH = "/internal/v1/events"
SERVICE = "core"
# The receiver's answer is a few dozen bytes. Anything much bigger is not its answer and is not
# read into memory.
MAX_ANSWER_BYTES = 64 * 1024


@dataclass(frozen=True)
class Answer:
    """What came back. `status_code` and `body` are None when there was no answer (`error` says
    why); `body` is also None when the answer was not JSON or too large."""

    status_code: int | None
    body: Any
    error: str = ""


class VendorAdmin:
    def __init__(
        self, base_url: str, secret: str, *, timeout: float, http: httpx.Client | None = None
    ) -> None:
        self._url = base_url.rstrip("/") + EVENTS_PATH
        self._secret = secret
        self._timeout = timeout
        self._http = http or httpx.Client()

    def send_event(self, envelope: dict[str, Any]) -> Answer:
        if not self._secret:
            return Answer(
                None, None, "no outbound secret configured (INTERNAL_HMAC_SECRET_OUTBOUND)"
            )
        body = json.dumps(envelope, ensure_ascii=False, separators=(",", ":")).encode()
        try:
            path = httpx.URL(self._url).path
        except httpx.InvalidURL:
            return Answer(None, None, "VENDOR_ADMIN_BASE_URL is malformed")
        nonce = secrets.token_urlsafe(24)  # 32 characters from the nonce's alphabet
        timestamp = int(time.time())
        signature = signing.sign(
            self._secret,
            timestamp,
            signing.SignedRequest(
                method="POST",
                path=path,
                query="",
                body=body,
                service=SERVICE,
                actor="",
                idempotency_key="",
                nonce=nonce,
            ),
        )
        headers = {
            "Content-Type": "application/json",
            "Accept-Encoding": "identity",  # a small compressed answer can unpack into gigabytes
            "X-Service": SERVICE,
            "X-Timestamp": str(timestamp),
            "X-Nonce": nonce,
            "X-Signature": signature,
            "X-Request-Id": str(envelope["event_id"]),
        }
        try:
            # Redirects are not followed: a signature covers one path, and an event must not be
            # carried somewhere the configuration did not name.
            with self._http.stream(
                "POST",
                self._url,
                content=body,
                headers=headers,
                timeout=self._timeout,
                follow_redirects=False,
            ) as response:
                return Answer(response.status_code, _json_or_none(response))
        except httpx.HTTPError as error:  # timeouts, connection failures, a broken stream
            return Answer(None, None, f"{type(error).__name__}: {error}")


def _json_or_none(response: httpx.Response) -> Any:
    read = b""
    for chunk in response.iter_bytes():
        read += chunk
        if len(read) > MAX_ANSWER_BYTES:
            return None
    try:
        return json.loads(read)
    except (ValueError, RecursionError):
        return None


def vendor_admin() -> VendorAdmin:
    return VendorAdmin(
        settings.VENDOR_ADMIN_BASE_URL,
        settings.INTERNAL_HMAC_SECRET_OUTBOUND,
        timeout=settings.INTERNAL_CALL_TIMEOUT_SECONDS,
    )
