"""Razorpay client: create an order, send a refund, list an order's payments, and verify a
webhook signature.

Online payment is off until the business account is approved (ONLINE_PAYMENTS_ENABLED). Nothing
here runs unless Razorpay is configured (the switch only stops new payments), and the tests use a
fake client, so no test touches the network.

The shapes follow Razorpay's public API (https://razorpay.com/docs/api/): orders are created with
an amount in paise, the customer pays through Razorpay's checkout, and Razorpay then tells us
with signed webhooks. They are written from the documentation and have NOT been run against a
Razorpay account (this repository has no test keys): confirm them with a test-mode run before
turning the switch on. Only this file knows the HTTP details.
"""

import hashlib
import hmac
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx
from django.conf import settings

API_BASE = "https://api.razorpay.com/v1"
TIMEOUT_SECONDS = 15.0


class RazorpayUnavailable(Exception):
    """Razorpay could not be reached or is overloaded. Worth trying again later."""


class RazorpayRejected(Exception):
    """Razorpay refused the request (bad amount, unknown payment...). Trying again will not help."""


class RazorpayNotConfigured(Exception):
    """Online payment is switched on but the keys are missing."""


@dataclass(frozen=True)
class ProviderOrder:
    id: str
    amount_paise: int


@dataclass(frozen=True)
class ProviderRefund:
    id: str
    status: str
    notes: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class ProviderPayment:
    id: str
    order_id: str
    amount_paise: int
    status: str  # created, authorized, captured, refunded, failed


class RazorpayClient(Protocol):
    def create_order(
        self, amount_paise: int, receipt: str, notes: dict[str, str]
    ) -> ProviderOrder: ...

    def refund(
        self, payment_id: str, amount_paise: int, notes: dict[str, str]
    ) -> ProviderRefund: ...

    def refunds_of_payment(self, payment_id: str) -> list[ProviderRefund]: ...

    def payments_of_order(self, provider_order_id: str) -> list[ProviderPayment]: ...


def verify_webhook_signature(body: bytes, signature: str, secret: str) -> bool:
    """Razorpay signs the raw request body: hex HMAC-SHA256 with the webhook secret. Compared in
    constant time. An empty secret or signature never verifies."""
    if not secret or not signature:
        return False
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    # Bytes, not str: compare_digest raises TypeError on a str with non-ASCII characters, and
    # the signature header is whatever the caller sent.
    return hmac.compare_digest(expected.encode(), signature.encode("utf-8", "replace"))


class HttpRazorpayClient:
    def __init__(self, key_id: str, key_secret: str, http: httpx.Client | None = None) -> None:
        self._http = http or httpx.Client(
            base_url=API_BASE, auth=(key_id, key_secret), timeout=TIMEOUT_SECONDS
        )

    def _request(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        try:
            response = self._http.request(method, path, **kwargs)
        except httpx.HTTPError as error:  # timeouts, connection failures
            raise RazorpayUnavailable(str(error)) from error
        if response.status_code == 429 or response.status_code >= 500:
            raise RazorpayUnavailable(f"razorpay answered {response.status_code}")
        if response.status_code >= 400:
            raise RazorpayRejected(
                f"razorpay answered {response.status_code}: {response.text[:200]}"
            )
        try:
            body = response.json()
        except ValueError as error:
            raise RazorpayRejected("razorpay sent an unreadable answer") from error
        if not isinstance(body, dict):
            raise RazorpayRejected("razorpay sent an unexpected answer")
        return body

    def create_order(self, amount_paise: int, receipt: str, notes: dict[str, str]) -> ProviderOrder:
        body = self._request(
            "POST",
            "/orders",
            json={"amount": amount_paise, "currency": "INR", "receipt": receipt, "notes": notes},
        )
        try:
            return ProviderOrder(id=str(body["id"]), amount_paise=int(body["amount"]))
        except (KeyError, TypeError, ValueError) as error:
            raise RazorpayRejected("razorpay sent an order we cannot read") from error

    def refund(self, payment_id: str, amount_paise: int, notes: dict[str, str]) -> ProviderRefund:
        body = self._request(
            "POST", f"/payments/{payment_id}/refund", json={"amount": amount_paise, "notes": notes}
        )
        try:
            return ProviderRefund(id=str(body["id"]), status=str(body.get("status", "")))
        except (KeyError, TypeError) as error:
            raise RazorpayRejected("razorpay sent a refund we cannot read") from error

    def refunds_of_payment(self, payment_id: str) -> list[ProviderRefund]:
        """The refunds Razorpay already holds for a payment, with the notes we sent. Used before
        sending one, so a call that timed out after Razorpay accepted it is not sent twice."""
        # count=100, Razorpay's largest page: the default page of 10 could leave out our own
        # earlier refund, which would then be sent again.
        body = self._request("GET", f"/payments/{payment_id}/refunds", params={"count": 100})
        try:
            found = []
            for item in body.get("items", []):
                notes = item.get("notes")  # Razorpay sends [] when there are none
                found.append(
                    ProviderRefund(
                        id=str(item["id"]),
                        status=str(item.get("status", "")),
                        notes=notes if isinstance(notes, dict) else {},
                    )
                )
            return found
        except (KeyError, TypeError) as error:
            raise RazorpayRejected("razorpay sent refunds we cannot read") from error

    def payments_of_order(self, provider_order_id: str) -> list[ProviderPayment]:
        body = self._request("GET", f"/orders/{provider_order_id}/payments")
        try:
            return [
                ProviderPayment(
                    id=str(item["id"]),
                    order_id=str(item.get("order_id", provider_order_id)),
                    amount_paise=int(item["amount"]),
                    status=str(item["status"]),
                )
                for item in body.get("items", [])
            ]
        except (KeyError, TypeError, ValueError) as error:
            raise RazorpayRejected("razorpay sent payments we cannot read") from error


def razorpay_configured() -> bool:
    """The integration and every key are set, whatever ONLINE_PAYMENTS_ENABLED says.

    The switch only stops NEW online payments. Money for payments already started must still be
    recorded and refunded after it is turned off, so webhooks, the late-capture check and refunds
    need only this."""
    return bool(
        settings.USE_RAZORPAY
        and settings.RAZORPAY_KEY_ID
        and settings.RAZORPAY_KEY_SECRET
        and settings.RAZORPAY_WEBHOOK_SECRET
    )


def online_payments_ready() -> bool:
    """On, and able to work: the switch is on and Razorpay is configured."""
    return bool(settings.ONLINE_PAYMENTS_ENABLED and razorpay_configured())


def get_razorpay_client() -> RazorpayClient:
    if not razorpay_configured():
        raise RazorpayNotConfigured("razorpay is not configured: a key is missing")
    return HttpRazorpayClient(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET)
