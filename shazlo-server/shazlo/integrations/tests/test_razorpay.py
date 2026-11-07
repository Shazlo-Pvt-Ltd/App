"""The Razorpay client against a pretend Razorpay (httpx's mock transport): no network."""

import hashlib
import hmac
import json
from typing import Any

import httpx
import pytest

from shazlo.integrations.razorpay import (
    HttpRazorpayClient,
    ProviderOrder,
    ProviderPayment,
    ProviderRefund,
    RazorpayNotConfigured,
    RazorpayRejected,
    RazorpayUnavailable,
    get_razorpay_client,
    online_payments_ready,
    verify_webhook_signature,
)

SECRET = "whsec_test"


def client_with(handler: Any) -> HttpRazorpayClient:
    http = httpx.Client(
        base_url="https://api.razorpay.com/v1",
        auth=("rzp_test_key", "rzp_test_secret"),
        transport=httpx.MockTransport(handler),
    )
    return HttpRazorpayClient("rzp_test_key", "rzp_test_secret", http=http)


# --- the webhook signature ----------------------------------------------------------------


def sign(body: bytes, secret: str = SECRET) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def test_a_correctly_signed_body_verifies() -> None:
    body = b'{"event":"payment.captured"}'
    assert verify_webhook_signature(body, sign(body), SECRET)


def test_the_known_example_from_the_hmac_definition() -> None:
    # HMAC-SHA256("key", "The quick brown fox jumps over the lazy dog"), a published test vector.
    body = b"The quick brown fox jumps over the lazy dog"
    expected = "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"
    assert verify_webhook_signature(body, expected, "key")


@pytest.mark.parametrize(
    "tamper",
    [
        lambda body, sig: (body + b" ", sig),  # the body changed
        lambda body, sig: (
            body,
            sig[:-1] + ("0" if sig[-1] != "0" else "1"),
        ),  # the signature changed
        lambda body, sig: (body, ""),  # no signature
        lambda body, sig: (body, sig.upper()),  # the hex is case sensitive
    ],
)
def test_a_changed_body_or_signature_does_not_verify(tamper: Any) -> None:
    body = b'{"event":"payment.captured","amount":159800}'
    changed_body, changed_sig = tamper(body, sign(body))
    assert not verify_webhook_signature(changed_body, changed_sig, SECRET)


def test_a_signature_made_with_another_secret_does_not_verify() -> None:
    body = b"{}"
    assert not verify_webhook_signature(body, sign(body, "someone-elses"), SECRET)


def test_an_empty_secret_never_verifies_even_a_signature_made_with_it() -> None:
    body = b"{}"
    assert not verify_webhook_signature(body, sign(body, ""), "")


# --- creating an order --------------------------------------------------------------------


def test_an_order_is_created_with_the_amount_in_paise_and_our_receipt() -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["method"], seen["path"] = request.method, request.url.path
        seen["auth"] = request.headers["authorization"]
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json={"id": "order_ABC", "amount": 159800, "status": "created"})

    result = client_with(handler).create_order(159800, "group-1", {"orders": "SHZ-1"})

    assert result == ProviderOrder(id="order_ABC", amount_paise=159800)
    assert (seen["method"], seen["path"]) == ("POST", "/v1/orders")
    assert seen["body"] == {
        "amount": 159800,
        "currency": "INR",
        "receipt": "group-1",
        "notes": {"orders": "SHZ-1"},
    }
    assert seen["auth"].startswith("Basic ")  # the key id and secret travel as basic auth


@pytest.mark.parametrize("status", [429, 500, 502, 503])
def test_overload_and_server_errors_are_worth_retrying(status: int) -> None:
    client = client_with(lambda request: httpx.Response(status, text="busy"))
    with pytest.raises(RazorpayUnavailable):
        client.create_order(100, "r", {})


def test_a_timeout_or_a_dropped_connection_is_worth_retrying() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("slow")

    with pytest.raises(RazorpayUnavailable):
        client_with(handler).create_order(100, "r", {})


@pytest.mark.parametrize("status", [400, 401, 404])
def test_a_refusal_will_not_improve_so_it_is_not_retried(status: int) -> None:
    client = client_with(lambda request: httpx.Response(status, json={"error": {"code": "BAD"}}))
    with pytest.raises(RazorpayRejected):
        client.create_order(100, "r", {})


@pytest.mark.parametrize("body", ["not json", "[]", "{}", '{"id": "x"}'])
def test_an_answer_we_cannot_read_is_rejected(body: str) -> None:
    client = client_with(lambda request: httpx.Response(200, text=body))
    with pytest.raises(RazorpayRejected):
        client.create_order(100, "r", {})


# --- refunds and the payments of an order -------------------------------------------------


def test_a_refund_is_sent_for_a_payment_with_our_refund_id_in_the_notes() -> None:
    seen: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["path"], seen["body"] = request.url.path, json.loads(request.content)
        return httpx.Response(200, json={"id": "rfnd_1", "status": "processed"})

    result = client_with(handler).refund("pay_9", 50000, {"refund_id": "abc"})

    assert result == ProviderRefund(id="rfnd_1", status="processed")
    assert seen["path"] == "/v1/payments/pay_9/refund"
    assert seen["body"] == {"amount": 50000, "notes": {"refund_id": "abc"}}


def test_the_payments_of_an_order_are_listed() -> None:
    items = [
        {"id": "pay_1", "order_id": "order_A", "amount": 159800, "status": "failed"},
        {"id": "pay_2", "order_id": "order_A", "amount": 159800, "status": "captured"},
    ]
    client = client_with(lambda request: httpx.Response(200, json={"items": items}))
    assert client.payments_of_order("order_A") == [
        ProviderPayment("pay_1", "order_A", 159800, "failed"),
        ProviderPayment("pay_2", "order_A", 159800, "captured"),
    ]


def test_an_order_with_no_payments_lists_none() -> None:
    client = client_with(lambda request: httpx.Response(200, json={"items": []}))
    assert client.payments_of_order("order_A") == []


# --- the switch ---------------------------------------------------------------------------


KEYS = {
    "ONLINE_PAYMENTS_ENABLED": True,
    "USE_RAZORPAY": True,
    "RAZORPAY_KEY_ID": "rzp_test_key",
    "RAZORPAY_KEY_SECRET": "secret",
    "RAZORPAY_WEBHOOK_SECRET": "whsec",
}


def test_online_payment_is_ready_only_when_it_is_on_and_every_key_is_set(settings: Any) -> None:
    for name, value in KEYS.items():
        setattr(settings, name, value)
    assert online_payments_ready()
    for name in KEYS:
        original = getattr(settings, name)
        setattr(settings, name, False if isinstance(original, bool) else "")
        assert not online_payments_ready(), name
        setattr(settings, name, original)


def test_the_real_client_is_not_made_while_the_switch_is_off(settings: Any) -> None:
    settings.ONLINE_PAYMENTS_ENABLED = False
    with pytest.raises(RazorpayNotConfigured):
        get_razorpay_client()


def test_the_real_client_is_made_when_everything_is_set(settings: Any) -> None:
    for name, value in KEYS.items():
        setattr(settings, name, value)
    assert isinstance(get_razorpay_client(), HttpRazorpayClient)
