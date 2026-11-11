"""Regression tests for the payment and order-state defects found by the PR 67 audit.

Each test failed on the code before its fix, for the reason in its docstring.
"""

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from django.test import Client
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.integrations import razorpay as razorpay_module
from shazlo.integrations.razorpay import ProviderPayment, RazorpayRejected
from shazlo.orders import timers
from shazlo.orders.checkout import order_place
from shazlo.orders.models import Order, Refund, Return
from shazlo.orders.online import (
    online_payment_start,
    online_refund_send,
    payment_captured,
    resend_pending_refunds,
)
from shazlo.orders.refunds import refund_issue, refund_process
from shazlo.orders.returns import return_decide, return_request
from shazlo.orders.services import cart_add
from shazlo.orders.tests.fake_razorpay import FakeRazorpay, signature_of, webhook_body
from shazlo.orders.tests.support import customer, delivered_order, make_serviceable, shop
from shazlo.orders.transitions import order_deliver
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db

URL = "/api/v1/webhooks/razorpay"
NOW = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)
MINUTE = timedelta(minutes=1)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def unpaid_online(age: timedelta = 20 * MINUTE) -> tuple[Order, str]:
    """An online order placed `age` before NOW, with its Razorpay order made and unpaid."""
    user = customer()
    _, variant_id = shop()
    cart_add(user, variant_id, 2)
    (order,) = order_place(
        user,
        address_id=AddressFactory.create(user=user).pk,
        payment_method="online",
        idempotency_key=uuid.uuid4().hex,
    )
    intent = online_payment_start([order])
    assert intent is not None
    Order.objects.filter(pk=order.pk).update(placed_at=NOW - age)
    return Order.objects.get(pk=order.pk), intent.razorpay_order_id


def paid_online() -> Order:
    order, provider_order_id = unpaid_online()
    assert payment_captured(provider_order_id, "pay_1", order.total_paise, {"id": "pay_1"}) == (
        "processed"
    )
    return reload(order)


def reload(order: Order) -> Order:
    return Order.objects.get(pk=order.pk)


def post(client: Client, body: bytes, event_id: str, signature: str | None = None) -> Any:
    return client.post(
        URL,
        data=body,
        content_type="application/json",
        HTTP_X_RAZORPAY_SIGNATURE=signature_of(body) if signature is None else signature,
        HTTP_X_RAZORPAY_EVENT_ID=event_id,
    )


def refund_event(event: str, refund: Refund, status: str) -> bytes:
    return webhook_body(
        event,
        refund={
            "id": refund.provider_refund_id,
            "entity": "refund",
            "amount": refund.amount_paise,
            "currency": "INR",
            "payment_id": "pay_1",
            "notes": {"refund_id": str(refund.pk), "order_id": str(refund.order_id)},
            "status": status,
        },
    )


# --- refunds Razorpay could not send ----------------------------------------------------------


def test_a_refund_razorpay_reports_failed_is_marked_failed_and_can_be_replaced(
    razorpay: FakeRazorpay, client: Client
) -> None:
    """refund.failed was ignored: the refund stayed pending for ever (the sweep skips refunds
    Razorpay already has), and since pending refunds count against what can be refunded, a
    replacement was refused with refund_too_large. The customer's money was stuck."""
    order = paid_online()
    refund = refund_issue(order.pk, order.total_paise, "goodwill")
    online_refund_send(refund.pk)
    refund.refresh_from_db()
    assert refund.provider_refund_id and refund.status == "pending"

    response = post(client, refund_event("refund.failed", refund, "failed"), "evt_rf_1")

    assert (response.status_code, response.json()) == (200, {"status": "refund_failed"})
    refund.refresh_from_db()
    assert refund.status == "failed"
    replacement = refund_issue(order.pk, order.total_paise, "the first one failed at Razorpay")
    assert replacement.status == "pending"


def test_a_failed_refund_that_razorpay_later_processes_is_recorded(
    razorpay: FakeRazorpay, client: Client
) -> None:
    order = paid_online()
    refund = refund_issue(order.pk, order.total_paise, "goodwill")
    online_refund_send(refund.pk)
    refund.refresh_from_db()
    post(client, refund_event("refund.failed", refund, "failed"), "evt_rf_2")
    post(client, refund_event("refund.processed", refund, "processed"), "evt_rp_2")
    refund.refresh_from_db()
    assert refund.status == "processed"
    assert reload(order).payment_status == "refunded"


def test_a_refund_razorpay_answers_failed_is_not_left_pending(razorpay: FakeRazorpay) -> None:
    """A refund call (or the check for one already sent) that answers status=failed left the
    refund pending with Razorpay's id, where nothing would ever look at it again."""
    order = paid_online()
    refund = refund_issue(order.pk, order.total_paise, "goodwill")
    razorpay.refund_status = "failed"
    online_refund_send(refund.pk)
    refund.refresh_from_db()
    assert refund.status == "failed" and refund.provider_refund_id


def test_the_sweep_stops_reporting_a_failed_refund_once_it_is_replaced(
    razorpay: FakeRazorpay, caplog: pytest.LogCaptureFixture
) -> None:
    """Every refund failed over a day ago was reported every ten minutes, for ever, even after
    an admin had replaced it with one that went through."""
    order = paid_online()
    failed = refund_issue(order.pk, order.total_paise, "goodwill")
    Refund.objects.filter(pk=failed.pk).update(
        status="failed", created_at=timezone.now() - timedelta(days=3)
    )
    with caplog.at_level(logging.ERROR, logger="shazlo.orders.online"):
        resend_pending_refunds(timezone.now())
    assert "1 failed and not replaced" in caplog.text

    caplog.clear()
    replacement = refund_issue(order.pk, order.total_paise, "again")
    Refund.objects.filter(pk=replacement.pk).update(provider_refund_id="rfnd_ok")
    refund_process(replacement.pk, provider_refund_id="rfnd_ok")
    with caplog.at_level(logging.ERROR, logger="shazlo.orders.online"):
        resend_pending_refunds(timezone.now())
    assert not [r for r in caplog.records if r.levelno >= logging.ERROR]


def test_an_online_refund_cannot_be_marked_processed_by_hand(razorpay: FakeRazorpay) -> None:
    """refund_process (meant for cash and UPI) accepted an online refund before it reached
    Razorpay: the payment was marked refunded and the send task then skipped it, so no money
    went back."""
    order = paid_online()
    refund = refund_issue(order.pk, order.total_paise, "goodwill")
    with pytest.raises(ApplicationError) as error:
        refund_process(refund.pk, reference="by hand")
    assert error.value.extra["code"] == "refund_sent_by_provider"
    online_refund_send(refund.pk)
    assert len(razorpay.refunds) == 1


def test_processing_again_keeps_the_provider_refund_id(razorpay: FakeRazorpay) -> None:
    order = paid_online()
    refund = refund_issue(order.pk, order.total_paise, "goodwill")
    Refund.objects.filter(pk=refund.pk).update(status="failed", provider_refund_id="rfnd_9")
    refund_process(refund.pk, provider_refund_id="rfnd_9")
    refund.refresh_from_db()
    assert (refund.status, refund.provider_refund_id) == ("processed", "rfnd_9")


# --- the webhook --------------------------------------------------------------------------


def test_a_non_ascii_signature_is_refused_not_a_server_error(razorpay: FakeRazorpay) -> None:
    """hmac.compare_digest raised TypeError on a str with non-ASCII characters: any caller got
    a 500 instead of a 400."""
    client = Client(raise_request_exception=False)
    body = b'{"event":"payment.captured","payload":{}}'
    response = post(client, body, "evt_x", signature="é" * 64)
    assert response.status_code == 400


def test_a_refund_note_that_is_not_our_id_is_recorded_not_retried_for_ever(
    razorpay: FakeRazorpay,
) -> None:
    """A refund made by hand in Razorpay's dashboard with a ticket number in notes.refund_id
    raised ValidationError (not a UUID): the event answered 500 and Razorpay retried it for ever."""
    client = Client(raise_request_exception=False)
    body = webhook_body(
        "refund.processed",
        refund={"id": "rfnd_dash_1", "payment_id": "pay_x", "amount": 100,
                "notes": {"refund_id": "TICKET-42"}, "status": "processed"},
    )  # fmt: skip
    response = post(client, body, "evt_foreign_refund")
    assert (response.status_code, response.json()) == (200, {"status": "unknown_refund"})


# --- switching online payments off -----------------------------------------------------------


def test_switching_online_payments_off_still_records_a_payment_already_started(
    razorpay: FakeRazorpay, client: Client, settings: Any
) -> None:
    """With the switch off the webhook answered "ignored" (so Razorpay never retried) and the
    unpaid timer then cancelled the order: the money was taken and never recorded or refunded."""
    order, provider_order_id = unpaid_online()
    razorpay.payments[provider_order_id] = [
        ProviderPayment("pay_1", provider_order_id, order.total_paise, "captured")
    ]
    settings.ONLINE_PAYMENTS_ENABLED = False
    body = webhook_body(
        "payment.captured",
        payment={"id": "pay_1", "order_id": provider_order_id,
                 "amount": order.total_paise, "status": "captured"},
    )  # fmt: skip
    response = post(client, body, "evt_captured")
    assert (response.status_code, response.json()) == (200, {"status": "processed"})
    timers.cancel_unpaid_online(NOW)
    after = reload(order)
    assert (after.status, after.payment_status) == ("placed", "paid")


def test_without_razorpay_keys_the_timer_does_not_cancel_an_order_it_cannot_check(
    razorpay: FakeRazorpay, settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """late_capture_found answered "not paid" when the keys were missing, so the order was
    cancelled although the customer may have paid."""
    order, _ = unpaid_online()
    settings.USE_RAZORPAY = False
    monkeypatch.setattr(
        "shazlo.orders.online.get_razorpay_client", razorpay_module.get_razorpay_client
    )
    assert timers.cancel_unpaid_online(NOW) == 0
    assert reload(order).status == "placed"


def test_the_switch_off_still_stops_new_razorpay_orders(
    razorpay: FakeRazorpay, settings: Any
) -> None:
    order, _ = unpaid_online()
    Order.objects.filter(pk=order.pk).update(placed_at=timezone.now())
    order.payments.all().delete()
    settings.ONLINE_PAYMENTS_ENABLED = False
    with pytest.raises(ApplicationError) as error:
        online_payment_start([reload(order)])
    assert error.value.extra["code"] == "payment_unavailable"
    assert len(razorpay.orders) == 1  # only the one made while the switch was on


# --- the unpaid-online timer -------------------------------------------------------------------


def test_the_unpaid_timer_does_not_cancel_an_order_paid_after_razorpay_was_asked(
    razorpay: FakeRazorpay,
) -> None:
    """The timer asked Razorpay about every order of the batch first and cancelled afterwards,
    without looking at the payment status again: an order whose payment.captured webhook landed
    in between was cancelled as unpaid and its money sent back."""
    older, older_rzp = unpaid_online(21 * MINUTE)
    newer, newer_rzp = unpaid_online(20 * MINUTE)
    asked = razorpay.payments_of_order

    def payments_of_order(provider_order_id: str) -> list[ProviderPayment]:
        if provider_order_id == newer_rzp:  # the older order's webhook lands now
            payment_captured(older_rzp, "pay_older", older.total_paise, {"id": "pay_older"})
        return asked(provider_order_id)

    razorpay.payments_of_order = payments_of_order  # type: ignore[method-assign]
    assert timers.cancel_unpaid_online(NOW) == 1
    after = reload(older)
    assert (after.status, after.payment_status) == ("placed", "paid")
    assert not Refund.objects.filter(order=after).exists()
    assert reload(newer).status == "cancelled"


def test_orders_razorpay_cannot_answer_for_do_not_starve_newer_ones(
    razorpay: FakeRazorpay, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The batch was always the oldest unpaid orders. Orders the timer has to leave alone kept
    their place at its head, so once a batch of them existed no newer order was looked at."""
    monkeypatch.setattr(timers, "BATCH", 1)
    stuck, stuck_rzp = unpaid_online(30 * MINUTE)
    fresh, _ = unpaid_online(20 * MINUTE)
    asked = razorpay.payments_of_order

    def payments_of_order(provider_order_id: str) -> list[ProviderPayment]:
        if provider_order_id == stuck_rzp:
            raise RazorpayRejected("400: The id provided does not exist")
        return asked(provider_order_id)

    razorpay.payments_of_order = payments_of_order  # type: ignore[method-assign]
    timers.cancel_unpaid_online(NOW)
    timers.cancel_unpaid_online(NOW + MINUTE)
    assert reload(stuck).status == "placed"
    assert reload(fresh).status == "cancelled"


# --- deliver sent again ----------------------------------------------------------------------


def test_marking_delivered_again_does_not_undo_an_open_return() -> None:
    """order_deliver accepted any state ADMIN may move to delivered, including return_requested
    (that move means "return declined"): a repeated deliver command undid the return, told the
    customer it was declined, and left the Return row open for ever."""
    user = customer()
    order, _ = delivered_order(user, returnable=True, return_window_days=7)
    return_request(user, order.pk, [order.items.get().pk], "Too small")

    with pytest.raises(ApplicationError) as error:
        order_deliver(order.pk)

    assert error.value.extra["code"] == "invalid_transition"
    assert reload(order).status == "return_requested"
    open_return = Return.objects.get(order=order)
    assert return_decide(open_return.pk, approve=True).status == "returned"


def test_deliver_sent_twice_is_still_safe() -> None:
    order, _ = delivered_order()
    assert order_deliver(order.pk).status == "delivered"
