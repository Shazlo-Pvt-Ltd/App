"""A pretend Razorpay for tests: remembers what it was asked and can be told to fail."""

import hashlib
import hmac
import json
import time
from typing import Any

from shazlo.integrations.razorpay import (
    ProviderOrder,
    ProviderPayment,
    ProviderRefund,
    RazorpayRejected,
    RazorpayUnavailable,
)

KEY_ID = "rzp_test_key"
WEBHOOK_SECRET = "whsec_test"


class FakeRazorpay:
    def __init__(self) -> None:
        self.orders: list[dict[str, Any]] = []
        self.refunds: list[dict[str, Any]] = []
        self.payments: dict[str, list[ProviderPayment]] = {}  # by provider order id
        self.down = False  # every call raises RazorpayUnavailable
        self.refuse_orders = False
        self.refuse_refunds = False
        self.refund_status = "pending"
        self.order_delay = 0.0  # seconds create_order takes, so concurrent callers overlap
        self.timeout_after_refund = False  # Razorpay accepts the refund, but the answer is lost

    def _check(self) -> None:
        if self.down:
            raise RazorpayUnavailable("pretend outage")

    def create_order(self, amount_paise: int, receipt: str, notes: dict[str, str]) -> ProviderOrder:
        self._check()
        if self.order_delay:
            time.sleep(self.order_delay)
        if self.refuse_orders:
            raise RazorpayRejected("pretend refusal")
        provider_id = f"order_{len(self.orders) + 1:04d}"
        self.orders.append(
            {"id": provider_id, "amount": amount_paise, "receipt": receipt, "notes": notes}
        )
        return ProviderOrder(id=provider_id, amount_paise=amount_paise)

    def refund(self, payment_id: str, amount_paise: int, notes: dict[str, str]) -> ProviderRefund:
        self._check()
        if self.refuse_refunds:
            raise RazorpayRejected("pretend refusal")
        provider_id = f"rfnd_{len(self.refunds) + 1:04d}"
        self.refunds.append(
            {"id": provider_id, "payment_id": payment_id, "amount": amount_paise, "notes": notes}
        )
        if self.timeout_after_refund:
            raise RazorpayUnavailable("pretend timeout after the refund was made")
        return ProviderRefund(id=provider_id, status=self.refund_status, notes=notes)

    def refunds_of_payment(self, payment_id: str) -> list[ProviderRefund]:
        self._check()
        return [
            ProviderRefund(id=r["id"], status=self.refund_status, notes=r["notes"])
            for r in self.refunds
            if r["payment_id"] == payment_id
        ]

    def payments_of_order(self, provider_order_id: str) -> list[ProviderPayment]:
        self._check()
        return list(self.payments.get(provider_order_id, []))


def webhook_body(event: str, **entities: dict[str, Any]) -> bytes:
    """What Razorpay sends: {"event": ..., "payload": {"payment": {"entity": {...}}, ...}}."""
    payload = {kind: {"entity": entity} for kind, entity in entities.items()}
    return json.dumps({"entity": "event", "event": event, "payload": payload}).encode()


def signature_of(body: bytes, secret: str = WEBHOOK_SECRET) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
