"""POST /api/v1/webhooks/razorpay: signature, replays, and each event."""

import json
import uuid
from typing import Any

import pytest
from django.test import Client

from shazlo.orders import online
from shazlo.orders.checkout import order_place
from shazlo.orders.models import Order, OutboxEvent, Payment, Refund, WebhookEvent
from shazlo.orders.online import online_payment_start
from shazlo.orders.refunds import refund_issue
from shazlo.orders.services import cart_add
from shazlo.orders.tests.fake_razorpay import (
    FakeRazorpay,
    signature_of,
    webhook_body,
)
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db

URL = "/api/v1/webhooks/razorpay"


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def post(
    client: Client,
    body: bytes,
    *,
    event_id: str | None = "evt_1",
    signature: str | None = None,
) -> Any:
    headers: dict[str, Any] = {}
    headers["HTTP_X_RAZORPAY_SIGNATURE"] = signature_of(body) if signature is None else signature
    if event_id is not None:
        headers["HTTP_X_RAZORPAY_EVENT_ID"] = event_id
    return client.post(URL, data=body, content_type="application/json", **headers)


def awaiting_payment(quantity: int = 2) -> tuple[Order, str]:
    """An online order whose Razorpay order exists and is unpaid."""
    user = customer()
    _, variant_id = shop(price=79900)
    cart_add(user, variant_id, quantity)
    (order,) = order_place(
        user,
        address_id=AddressFactory.create(user=user).pk,
        payment_method="online",
        idempotency_key=uuid.uuid4().hex,
    )
    intent = online_payment_start([order])
    assert intent is not None
    return Order.objects.get(pk=order.pk), intent.razorpay_order_id


def captured(provider_order_id: str, amount: int, payment_id: str = "pay_1") -> bytes:
    return webhook_body(
        "payment.captured",
        payment={
            "id": payment_id,
            "order_id": provider_order_id,
            "amount": amount,
            "status": "captured",
        },
    )


# --- who may call it ----------------------------------------------------------------------


def test_while_online_payments_are_off_the_endpoint_does_nothing(
    client: Client, settings: Any
) -> None:
    settings.ONLINE_PAYMENTS_ENABLED = False
    response = post(client, b'{"event":"payment.captured"}')
    assert (response.status_code, response.json()) == (200, {"status": "ignored"})
    assert not WebhookEvent.objects.exists()


def test_a_wrong_or_missing_signature_is_refused_and_nothing_is_read(
    client: Client, razorpay: FakeRazorpay
) -> None:
    order, provider_order = awaiting_payment()
    body = captured(provider_order, order.total_paise)
    for signature in ("", "0" * 64, signature_of(body, "another-secret")):
        response = post(client, body, signature=signature)
        assert response.status_code == 400
        assert response.json() == {"detail": "invalid_signature"}
    assert not WebhookEvent.objects.exists()
    assert Order.objects.get(pk=order.pk).payment_status == "pending"


def test_a_body_changed_after_signing_is_refused(client: Client, razorpay: FakeRazorpay) -> None:
    order, provider_order = awaiting_payment()
    original = captured(provider_order, order.total_paise)
    tampered = captured(provider_order, 1)  # someone lowers the amount
    response = post(client, tampered, signature=signature_of(original))
    assert response.status_code == 400
    assert not WebhookEvent.objects.exists()


def test_the_signature_covers_the_exact_bytes_so_re_formatted_json_does_not_pass(
    client: Client, razorpay: FakeRazorpay
) -> None:
    order, provider_order = awaiting_payment()
    original = captured(provider_order, order.total_paise)
    reformatted = json.dumps(json.loads(original), indent=2).encode()
    assert post(client, reformatted, signature=signature_of(original)).status_code == 400


def test_a_missing_event_id_or_bad_json_is_refused(client: Client, razorpay: FakeRazorpay) -> None:
    body = webhook_body("payment.captured", payment={"id": "p", "order_id": "o", "amount": 1})
    assert post(client, body, event_id=None).status_code == 400
    assert post(client, body, event_id="x" * 81).status_code == 400
    not_json = b"this is not json"
    assert post(client, not_json).json() == {"detail": "invalid_json"}
    not_object = b"[1, 2, 3]"
    assert post(client, not_object).json() == {"detail": "invalid_json"}
    assert not WebhookEvent.objects.exists()


# --- payment.captured ---------------------------------------------------------------------


def test_a_captured_payment_marks_the_order_paid_and_the_event_is_kept(
    client: Client, razorpay: FakeRazorpay
) -> None:
    order, provider_order = awaiting_payment()

    response = post(client, captured(provider_order, order.total_paise), event_id="evt_cap")

    assert (response.status_code, response.json()) == (200, {"status": "processed"})
    after = Order.objects.get(pk=order.pk)
    assert (after.status, after.payment_status) == ("placed", "paid")
    stored = WebhookEvent.objects.get(pk="evt_cap")
    assert (stored.type, stored.outcome, stored.provider) == (
        "payment.captured",
        "processed",
        "razorpay",
    )
    assert OutboxEvent.objects.filter(type="payment.captured").count() == 1


def test_the_same_event_again_is_recognised_and_changes_nothing(
    client: Client, razorpay: FakeRazorpay
) -> None:
    order, provider_order = awaiting_payment()
    body = captured(provider_order, order.total_paise)
    post(client, body, event_id="evt_same")
    version = Order.objects.get(pk=order.pk).version

    again = post(client, body, event_id="evt_same")

    assert again.json() == {"status": "duplicate"}
    assert Order.objects.get(pk=order.pk).version == version
    assert WebhookEvent.objects.count() == 1


def test_a_different_event_id_for_the_same_payment_changes_nothing_either(
    client: Client, razorpay: FakeRazorpay
) -> None:
    order, provider_order = awaiting_payment()
    body = captured(provider_order, order.total_paise)
    post(client, body, event_id="evt_a")
    version = Order.objects.get(pk=order.pk).version
    assert post(client, body, event_id="evt_b").json() == {"status": "processed"}
    assert Order.objects.get(pk=order.pk).version == version
    assert Payment.objects.filter(status="paid").count() == 1


def test_a_wrong_amount_is_acknowledged_but_not_accepted(
    client: Client, razorpay: FakeRazorpay
) -> None:
    order, provider_order = awaiting_payment()
    response = post(client, captured(provider_order, order.total_paise - 1))
    assert response.status_code == 200  # retrying the same event could never fix it
    assert response.json() == {"status": "amount_mismatch"}
    assert Order.objects.get(pk=order.pk).payment_status == "pending"
    assert WebhookEvent.objects.get().outcome == "amount_mismatch"


def test_a_second_payment_for_a_paid_order_is_reported_for_a_person_to_send_back(
    client: Client, razorpay: FakeRazorpay, caplog: pytest.LogCaptureFixture
) -> None:
    """The customer was charged twice. It answered `processed`, and nobody was told."""
    order, provider_order = awaiting_payment()
    first = captured(provider_order, order.total_paise, "pay_1")
    second = captured(provider_order, order.total_paise, "pay_2")
    assert post(client, first, event_id="evt_a").json() == {"status": "processed"}
    version = Order.objects.get(pk=order.pk).version

    assert post(client, second, event_id="evt_b").json() == {"status": "second_payment"}

    assert "pay_2" in caplog.text
    assert Payment.objects.get().provider_payment_id == "pay_1"
    assert Order.objects.get(pk=order.pk).version == version
    assert online.report_unreconciled_payments() == 1
    # The first payment told again is still only a replay.
    assert post(client, first, event_id="evt_c").json() == {"status": "processed"}
    assert online.report_unreconciled_payments() == 1


def test_a_payment_for_an_unknown_order_is_acknowledged_and_recorded_as_unknown(
    client: Client, razorpay: FakeRazorpay
) -> None:
    response = post(client, captured("order_nobody", 100))
    assert response.json() == {"status": "unknown_payment"}
    assert WebhookEvent.objects.get().outcome == "unknown_payment"


# --- the other events ---------------------------------------------------------------------


def test_a_failed_payment_is_recorded_and_the_order_stays_open(
    client: Client, razorpay: FakeRazorpay
) -> None:
    order, provider_order = awaiting_payment()
    body = webhook_body(
        "payment.failed",
        payment={"id": "pay_x", "order_id": provider_order, "amount": order.total_paise},
    )
    assert post(client, body).json() == {"status": "processed"}
    after = Order.objects.get(pk=order.pk)
    assert (after.status, after.payment_status) == ("placed", "failed")


def test_a_processed_refund_finishes_the_refund(
    client: Client, razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    order, provider_order = awaiting_payment()
    post(client, captured(provider_order, order.total_paise), event_id="evt_1")
    with django_capture_on_commit_callbacks(execute=True):
        refund = refund_issue(order.pk, order.total_paise, "x")
    refund.refresh_from_db()
    assert refund.provider_refund_id  # sent to Razorpay by the task

    body = webhook_body(
        "refund.processed",
        refund={
            "id": refund.provider_refund_id,
            "payment_id": "pay_1",
            "amount": order.total_paise,
        },
    )
    assert post(client, body, event_id="evt_2").json() == {"status": "processed"}

    refund.refresh_from_db()
    assert refund.status == "processed"
    assert Order.objects.get(pk=order.pk).payment_status == "refunded"


def test_a_refund_webhook_that_beats_our_own_call_is_matched_by_the_id_in_the_notes(
    client: Client, razorpay: FakeRazorpay
) -> None:
    order, provider_order = awaiting_payment()
    post(client, captured(provider_order, order.total_paise), event_id="evt_1")
    refund = refund_issue(order.pk, 50000, "x")  # (no callbacks run: our call has not happened yet)
    assert refund.provider_refund_id == ""

    body = webhook_body(
        "refund.processed",
        refund={
            "id": "rfnd_early",
            "payment_id": "pay_1",
            "amount": 50000,
            "notes": {"refund_id": str(refund.pk)},
        },
    )
    assert post(client, body, event_id="evt_2").json() == {"status": "processed"}
    refund.refresh_from_db()
    assert (refund.status, refund.provider_refund_id) == ("processed", "rfnd_early")


def test_a_refund_we_do_not_know_is_reported_not_guessed(
    client: Client, razorpay: FakeRazorpay
) -> None:
    body = webhook_body("refund.processed", refund={"id": "rfnd_stranger", "amount": 1})
    assert post(client, body).json() == {"status": "unknown_refund"}
    assert not Refund.objects.exists()


def test_an_event_we_do_not_handle_is_stored_and_ignored(
    client: Client, razorpay: FakeRazorpay
) -> None:
    body = webhook_body("order.paid", order={"id": "order_x"})
    assert post(client, body).json() == {"status": "ignored"}
    assert WebhookEvent.objects.get().outcome == "ignored"


@pytest.mark.parametrize(
    "body",
    [
        json.dumps({"event": "payment.captured"}).encode(),
        json.dumps({"event": "payment.captured", "payload": {"payment": {}}}).encode(),
        json.dumps(
            {"event": "payment.captured", "payload": {"payment": {"entity": {"id": "p"}}}}
        ).encode(),
        json.dumps({"event": "refund.processed", "payload": {"refund": {"entity": []}}}).encode(),
    ],
)
def test_a_malformed_event_is_acknowledged_and_recorded_not_a_crash(
    client: Client, razorpay: FakeRazorpay, body: bytes
) -> None:
    response = post(client, body)
    assert (response.status_code, response.json()) == (200, {"status": "malformed"})
    assert WebhookEvent.objects.get().outcome == "malformed"


def test_if_handling_crashes_nothing_is_kept_so_the_providers_retry_works(
    client: Client, razorpay: FakeRazorpay, monkeypatch: pytest.MonkeyPatch
) -> None:
    order, provider_order = awaiting_payment()
    body = captured(provider_order, order.total_paise)
    real = online._dispatch
    monkeypatch.setattr(
        online, "_dispatch", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom"))
    )
    crashing = Client(raise_request_exception=False)
    assert post(crashing, body, event_id="evt_retry").status_code == 500
    assert not WebhookEvent.objects.exists()  # rolled back with everything else

    monkeypatch.setattr(online, "_dispatch", real)
    assert post(client, body, event_id="evt_retry").json() == {"status": "processed"}
    assert Order.objects.get(pk=order.pk).payment_status == "paid"


def test_the_payers_details_are_never_stored(client: Client, razorpay: FakeRazorpay) -> None:
    order, provider_order = awaiting_payment()
    body = webhook_body(
        "payment.captured",
        payment={
            "id": "pay_1",
            "order_id": provider_order,
            "amount": order.total_paise,
            "status": "captured",
            "method": "upi",
            "email": "asha@example.com",
            "contact": "+919812345678",
            "vpa": "asha@okbank",
            "card": {"name": "Asha Shah", "last4": "1111"},
            "upi": {"vpa": "asha@okbank"},
        },
    )

    assert post(client, body, event_id="evt_payer").status_code == 200

    stored = WebhookEvent.objects.get(pk="evt_payer").payload
    payment = Payment.objects.get(order=order)
    text = json.dumps([stored, payment.raw])
    for secret in ("asha@example.com", "9812345678", "okbank", "Asha Shah"):
        assert secret not in text
    assert stored["event"] == "payment.captured"
    assert stored["payload"]["payment"]["entity"]["id"] == "pay_1"
    assert payment.raw["method"] == "upi" and payment.raw["status"] == "captured"
