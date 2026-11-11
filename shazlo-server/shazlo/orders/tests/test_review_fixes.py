"""Regression tests for what the independent review of phase 5 found.

Each test names the problem it guards against. They were written to fail on the code as it was
when the review ran, and pass after the fix.
"""

import json
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from shazlo.core.exceptions import ApplicationError
from shazlo.integrations.razorpay import ProviderPayment, RazorpayRejected, RazorpayUnavailable
from shazlo.orders import timers
from shazlo.orders.checkout import order_place
from shazlo.orders.models import Order, OutboxEvent, Payment, Refund, WebhookEvent
from shazlo.orders.online import (
    REFUND_CLAIM_LEASE,
    online_payment_start,
    online_refund_send,
    payment_captured,
    payment_failed,
    report_unreconciled_payments,
    resend_pending_refunds,
    webhook_handle,
)
from shazlo.orders.payments import payment_collect
from shazlo.orders.refunds import order_close_returned, refund_issue, refund_process
from shazlo.orders.returns import return_decide, return_request
from shazlo.orders.services import cart_add
from shazlo.orders.tests.fake_razorpay import FakeRazorpay, webhook_body
from shazlo.orders.tests.support import (
    customer,
    delivered_order,
    make_serviceable,
    place_order,
    shop,
)
from shazlo.orders.transitions import order_cancel
from shazlo.users.models import User
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db

NOW = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def code(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


def reload(order: Order) -> Order:
    return Order.objects.get(pk=order.pk)


def online_order(user: User | None = None, quantity: int = 2) -> Order:
    user = user or customer()
    _, variant_id = shop(price=79900)
    cart_add(user, variant_id, quantity)
    (order,) = order_place(
        user,
        address_id=AddressFactory.create(user=user).pk,
        payment_method="online",
        idempotency_key=uuid.uuid4().hex,
    )
    return order


def paid_online_refund(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> tuple[Order, Refund]:
    """A paid online order, cancelled, whose refund has been asked for but not yet sent."""
    user = customer()
    order = online_order(user)
    intent = online_payment_start([order])
    assert intent is not None
    payment_captured(intent.razorpay_order_id, "pay_1", order.total_paise, {})
    order_cancel(user, order.pk)  # callbacks are not run: the refund stays unsent
    return order, Refund.objects.get()


# --- 1. a refund must not go out twice ----------------------------------------------------


def test_a_refund_whose_call_timed_out_after_razorpay_took_it_is_adopted_not_sent_again(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    _, refund = paid_online_refund(razorpay, django_capture_on_commit_callbacks)
    razorpay.timeout_after_refund = True  # Razorpay accepts it, but the answer is lost

    with pytest.raises(RazorpayUnavailable):
        online_refund_send(refund.pk)  # the Celery task would retry on this

    razorpay.timeout_after_refund = False
    online_refund_send(refund.pk)  # the retry

    assert len(razorpay.refunds) == 1  # asked Razorpay what it already holds, found ours
    refund.refresh_from_db()
    assert refund.provider_refund_id == razorpay.refunds[0]["id"]


def test_two_runs_of_the_same_refund_task_send_it_once(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    _, refund = paid_online_refund(razorpay, django_capture_on_commit_callbacks)
    online_refund_send(refund.pk)
    Refund.objects.filter(pk=refund.pk).update(provider_refund_id="")  # as if that write was lost
    online_refund_send(refund.pk)
    assert len(razorpay.refunds) == 1


def test_a_refund_another_worker_is_sending_is_left_alone_until_its_claim_runs_out(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    _, refund = paid_online_refund(razorpay, django_capture_on_commit_callbacks)
    Refund.objects.filter(pk=refund.pk).update(send_claimed_at=NOW)

    online_refund_send(refund.pk, now=NOW + timedelta(minutes=1))  # claimed a minute ago
    assert razorpay.refunds == []

    online_refund_send(refund.pk, now=NOW + REFUND_CLAIM_LEASE + timedelta(seconds=1))
    assert len(razorpay.refunds) == 1  # the claim belonged to a dead worker


def test_a_failed_send_releases_the_claim_so_the_retry_can_go(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    _, refund = paid_online_refund(razorpay, django_capture_on_commit_callbacks)
    razorpay.down = True
    with pytest.raises(RazorpayUnavailable):
        online_refund_send(refund.pk)
    refund.refresh_from_db()
    assert refund.send_claimed_at is None

    razorpay.down = False
    online_refund_send(refund.pk)
    assert len(razorpay.refunds) == 1


def test_a_refund_we_marked_failed_is_recorded_if_razorpay_says_it_did_go_out(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    order, refund = paid_online_refund(razorpay, django_capture_on_commit_callbacks)
    Refund.objects.filter(pk=refund.pk).update(status="failed")

    with pytest.raises(ApplicationError) as unconfirmed:
        refund_process(refund.pk)  # nobody confirmed it
    assert code(unconfirmed) == "refund_not_pending"

    body = webhook_body(
        "refund.processed",
        refund={
            "id": "rfnd_real",
            "payment_id": "pay_1",
            "amount": 1,
            "notes": {"refund_id": str(refund.pk)},
        },
    )
    assert webhook_handle("evt_refund", json.loads(body)) == "processed"
    refund.refresh_from_db()
    assert (refund.status, refund.provider_refund_id) == ("processed", "rfnd_real")
    assert reload(order).payment_status == "refunded"


# --- 2. a refund must not be lost with a message ------------------------------------------


def test_the_sweep_sends_a_refund_that_never_reached_razorpay(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    _, refund = paid_online_refund(razorpay, django_capture_on_commit_callbacks)
    Refund.objects.filter(pk=refund.pk).update(created_at=NOW - timedelta(minutes=10))

    assert resend_pending_refunds(NOW) == 1

    assert len(razorpay.refunds) == 1
    refund.refresh_from_db()
    assert refund.provider_refund_id != ""
    assert resend_pending_refunds(NOW) == 0  # nothing left to send


def test_the_sweep_leaves_a_refund_alone_that_is_still_being_sent_normally(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    _, refund = paid_online_refund(razorpay, django_capture_on_commit_callbacks)
    Refund.objects.filter(pk=refund.pk).update(created_at=NOW - timedelta(minutes=1))
    assert resend_pending_refunds(NOW) == 0
    assert razorpay.refunds == []


def test_the_sweep_survives_razorpay_being_down_and_shouts_about_a_refund_stuck_for_a_day(
    razorpay: FakeRazorpay,
    django_capture_on_commit_callbacks: Any,
    caplog: pytest.LogCaptureFixture,
) -> None:
    _, refund = paid_online_refund(razorpay, django_capture_on_commit_callbacks)
    Refund.objects.filter(pk=refund.pk).update(created_at=NOW - timedelta(days=2))
    razorpay.down = True

    with caplog.at_level(logging.WARNING):
        assert resend_pending_refunds(NOW) == 1  # it tried, and did not raise

    assert any("still cannot be sent" in r.getMessage() for r in caplog.records)
    assert any("over a day" in r.getMessage() for r in caplog.records)


def test_the_refund_sweep_is_on_the_beat_schedule() -> None:
    from config.celery import app

    scheduled = {e["task"] for e in app.conf.beat_schedule.values()}
    assert "shazlo.orders.tasks.resend_pending_online_refunds" in scheduled
    assert "shazlo.orders.tasks.report_unreconciled_payments" in scheduled


# --- 3. a cash order is never given an online payment -------------------------------------


def test_a_cash_order_replayed_as_online_gets_no_payment_intent(razorpay: FakeRazorpay) -> None:
    order, _ = place_order(method="cod")
    assert online_payment_start([order]) is None
    assert razorpay.orders == []
    assert not Payment.objects.exists()


# --- 4. two starts at once make one Razorpay order ----------------------------------------


def test_starting_twice_is_still_one_razorpay_order_and_one_payment(razorpay: FakeRazorpay) -> None:
    order = online_order()
    first = online_payment_start([order])
    second = online_payment_start([order])
    assert first == second
    assert len(razorpay.orders) == 1
    assert Payment.objects.count() == 1


def test_a_failed_payment_attempt_can_be_tried_again_on_the_same_razorpay_order(
    razorpay: FakeRazorpay,
) -> None:
    order = online_order()
    intent = online_payment_start([order])
    assert intent is not None
    payment_failed(intent.razorpay_order_id, {"id": "pay_x"})
    assert reload(order).payment_status == "failed"

    again = online_payment_start([reload(order)])

    assert again == intent  # the same Razorpay order: the customer can pay on it again
    assert len(razorpay.orders) == 1
    assert (
        payment_captured(intent.razorpay_order_id, "pay_ok", order.total_paise, {}) == "processed"
    )
    assert reload(order).payment_status == "paid"


def test_a_failure_event_for_a_second_attempt_does_not_undo_a_paid_order(
    razorpay: FakeRazorpay,
) -> None:
    order = online_order()
    intent = online_payment_start([order])
    assert intent is not None
    # A second Razorpay order for the same order, as the duplicate-start bug used to leave.
    Payment.objects.create(
        order=order,
        method="online",
        provider="razorpay",
        provider_order_id="order_second",
        amount_paise=order.total_paise,
        status="pending",
    )
    payment_captured(intent.razorpay_order_id, "pay_1", order.total_paise, {})
    assert reload(order).payment_status == "paid"

    assert payment_failed("order_second", {"id": "pay_2"}) == "processed"  # no exception

    assert reload(order).payment_status == "paid"
    assert Payment.objects.get(provider_order_id="order_second").status == "failed"


# --- 5. a goodwill refund must not close a return -----------------------------------------


def test_a_hundred_paise_goodwill_refund_does_not_close_a_returned_order() -> None:
    user = customer()
    order, _ = delivered_order(user, returnable=True, return_window_days=7)
    payment_collect(order.pk, order.total_paise)
    (item,) = order.items.all()
    return_request(user, order.pk, [item.pk], "x")
    return_decide(order.returns.get().pk, approve=True)

    refund_process(refund_issue(order.pk, 100, "goodwill").pk)

    after = reload(order)
    assert (after.status, after.payment_status) == ("returned", "paid")


# --- 6. a payment nobody understood is not ignored ----------------------------------------


def test_a_payment_of_the_wrong_amount_is_not_cancelled_over_and_is_reported(
    razorpay: FakeRazorpay, caplog: pytest.LogCaptureFixture
) -> None:
    order = online_order()
    intent = online_payment_start([order])
    assert intent is not None
    Order.objects.filter(pk=order.pk).update(placed_at=NOW - timedelta(minutes=30))
    razorpay.payments[intent.razorpay_order_id] = [
        ProviderPayment("pay_odd", intent.razorpay_order_id, order.total_paise - 100, "captured")
    ]

    with caplog.at_level(logging.ERROR):
        assert timers.cancel_unpaid_online(NOW) == 0  # money was taken: a person must look first

    assert reload(order).status == "placed"
    assert any("not accepted" in r.getMessage() for r in caplog.records)


def test_payments_nobody_understood_are_reported_every_hour(
    caplog: pytest.LogCaptureFixture,
) -> None:
    for outcome in ("amount_mismatch", "unknown_payment", "malformed", "processed", "ignored"):
        WebhookEvent.objects.create(
            event_id=f"evt_{outcome}",
            provider="razorpay",
            type="payment.captured",
            payload={},
            outcome=outcome,
        )
    old = WebhookEvent.objects.create(
        event_id="evt_old",
        provider="razorpay",
        type="payment.captured",
        payload={},
        outcome="amount_mismatch",
    )
    WebhookEvent.objects.filter(pk=old.pk).update(received_at=NOW - timedelta(days=30))

    with caplog.at_level(logging.ERROR):
        assert (
            report_unreconciled_payments(datetime.now(UTC)) == 3
        )  # not the old one, not the fine ones

    assert any(
        "need a person" in r.getMessage() and "evt_amount_mismatch" in r.getMessage()
        for r in caplog.records
    )


def test_when_everything_is_understood_nothing_is_reported(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.ERROR):
        assert report_unreconciled_payments(NOW) == 0
    assert not caplog.records


# --- 7. a return of unpaid cash must not leave the order stuck ----------------------------


def returned_order(*, collect: bool) -> Order:
    user = customer()
    order, _ = delivered_order(user, returnable=True, return_window_days=7)
    if collect:
        payment_collect(order.pk, order.total_paise)
    (item,) = order.items.all()
    return_request(user, order.pk, [item.pk], "x")
    return_decide(order.returns.get().pk, approve=True)
    return reload(order)


def test_a_returned_order_whose_cash_was_never_collected_can_be_closed() -> None:
    order = returned_order(collect=False)
    with pytest.raises(ApplicationError) as nothing_to_refund:
        refund_issue(order.pk, 100, "x")
    assert code(nothing_to_refund) == "nothing_to_refund"  # the reviewer's stuck state

    closed = order_close_returned(order.pk)

    assert closed.status == "refunded"
    assert closed.payment_status == "pending"  # no money ever moved
    assert order_close_returned(order.pk).version == closed.version  # repeating changes nothing


def test_a_returned_order_is_not_closed_while_paid_money_is_owed_back() -> None:
    order = returned_order(collect=True)
    with pytest.raises(ApplicationError) as caught:
        order_close_returned(order.pk)
    assert code(caught) == "refund_due"
    assert reload(order).status == "returned"


def test_only_a_returned_order_can_be_closed_this_way() -> None:
    order, _ = delivered_order()
    with pytest.raises(ApplicationError) as wrong_state:
        order_close_returned(order.pk)
    assert code(wrong_state) == "invalid_transition"
    with pytest.raises(ApplicationError) as unknown:
        order_close_returned(uuid.uuid4())
    assert code(unknown) == "not_found"


# --- 9. one bad order must not block the timers -------------------------------------------


def test_one_order_that_cannot_be_cancelled_does_not_stop_the_ones_behind_it(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    poison, _ = place_order()
    healthy, _ = place_order()
    Order.objects.filter(pk__in=[poison.pk, healthy.pk]).update(placed_at=NOW - timedelta(hours=50))
    real = timers.order_cancel_by

    def flaky(order_id: uuid.UUID, **kwargs: Any) -> Order:
        if order_id == poison.pk:
            raise RuntimeError("this one is broken")
        return real(order_id, **kwargs)

    monkeypatch.setattr(timers, "order_cancel_by", flaky)
    with caplog.at_level(logging.ERROR):
        assert timers.cancel_unconfirmed(NOW) == 1

    assert reload(healthy).status == "cancelled"
    assert reload(poison).status == "placed"
    assert any("could not cancel order" in r.getMessage() for r in caplog.records)


def test_the_oldest_orders_are_dealt_with_first(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(timers, "BATCH", 2)
    ages = [60, 90, 70]  # hours
    orders = []
    for hours in ages:
        order, _ = place_order()
        Order.objects.filter(pk=order.pk).update(placed_at=NOW - timedelta(hours=hours))
        orders.append(order)

    assert timers.cancel_unconfirmed(NOW) == 2

    statuses = {hours: reload(o).status for hours, o in zip(ages, orders, strict=True)}
    assert statuses == {90: "cancelled", 70: "cancelled", 60: "placed"}  # the 60-hour one waits


def test_asking_razorpay_has_a_time_budget_and_a_refusal_does_not_stop_the_batch(
    razorpay: FakeRazorpay, monkeypatch: pytest.MonkeyPatch
) -> None:
    refused, healthy = online_order(), online_order()
    for order in (refused, healthy):
        assert online_payment_start([order]) is not None
        Order.objects.filter(pk=order.pk).update(placed_at=NOW - timedelta(minutes=30))
    asked: list[str] = []
    original = razorpay.payments_of_order

    def picky(provider_order_id: str) -> Any:
        asked.append(provider_order_id)
        if len(asked) == 1:
            raise RazorpayRejected("pretend 4xx")
        return original(provider_order_id)

    razorpay.payments_of_order = picky  # type: ignore[method-assign]
    assert timers.cancel_unpaid_online(NOW) == 1  # one skipped, the other cancelled
    assert sorted([reload(refused).status, reload(healthy).status]) == ["cancelled", "placed"]

    monkeypatch.setattr(timers, "ASK_RAZORPAY_BUDGET_SECONDS", -1)  # out of time at once
    asked.clear()
    assert timers.cancel_unpaid_online(NOW) == 0
    assert asked == []


# --- 10. a second capture event for a refunded payment is harmless ------------------------


def test_a_second_capture_event_after_the_money_was_refunded_changes_nothing(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    order = online_order(user)
    intent = online_payment_start([order])
    assert intent is not None
    payment_captured(intent.razorpay_order_id, "pay_1", order.total_paise, {})
    order_cancel(user, order.pk)
    # What the refund.processed webhook does: an online refund is finished by Razorpay.
    refund_process(Refund.objects.get().pk, provider_refund_id="rfnd_1")
    assert reload(order).payment_status == "refunded"
    version = reload(order).version

    assert payment_captured(intent.razorpay_order_id, "pay_1", order.total_paise, {}) == "processed"

    after = reload(order)
    assert (after.payment_status, after.version) == ("refunded", version)
    assert OutboxEvent.objects.filter(type="payment.captured").count() == 1
