"""Online payment: starting it, money arriving, and refunds going back through Razorpay."""

import logging
import uuid
from datetime import timedelta
from typing import Any

import pytest

from shazlo.core.exceptions import ApplicationError
from shazlo.integrations.razorpay import RazorpayUnavailable
from shazlo.orders.checkout import order_place
from shazlo.orders.models import (
    Inventory,
    Order,
    OutboxEvent,
    Payment,
    Refund,
    StockReservation,
)
from shazlo.orders.online import (
    online_payment_start,
    online_refund_send,
    payment_captured,
    payment_failed,
)
from shazlo.orders.refunds import refund_issue, refund_process
from shazlo.orders.services import cart_add
from shazlo.orders.tests.fake_razorpay import KEY_ID, FakeRazorpay
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.orders.transitions import order_cancel, order_confirm
from shazlo.users.models import User
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def checkout(
    user: User | None = None, prices: tuple[int, ...] = (79900,), quantity: int = 2, key: str = "k"
) -> tuple[list[Order], list[uuid.UUID]]:
    """Place an online checkout with one product per price (so one vendor order each)."""
    user = user or customer()
    variants = []
    for price in prices:
        _, variant_id = shop(price=price)
        cart_add(user, variant_id, quantity)
        variants.append(variant_id)
    address = AddressFactory.create(user=user)
    orders = order_place(user, address_id=address.pk, payment_method="online", idempotency_key=key)
    return orders, variants


def code(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


def reload(order: Order) -> Order:
    return Order.objects.get(pk=order.pk)


# --- starting a payment -------------------------------------------------------------------


def test_one_razorpay_order_is_made_for_the_checkout_and_a_pending_payment_per_order(
    razorpay: FakeRazorpay,
) -> None:
    orders, _ = checkout(prices=(79900,), quantity=2)

    intent = online_payment_start(orders)

    assert intent is not None
    assert (intent.provider, intent.amount_paise, intent.key_id) == ("razorpay", 159800, KEY_ID)
    (made,) = razorpay.orders
    assert made["amount"] == 159800
    assert made["receipt"] == str(orders[0].checkout_group_id)
    assert made["notes"]["orders"] == orders[0].number
    assert intent.razorpay_order_id == made["id"]
    (payment,) = Payment.objects.all()
    assert (payment.order_id, payment.method, payment.provider, payment.status) == (
        orders[0].pk,
        "online",
        "razorpay",
        "pending",
    )
    assert (payment.provider_order_id, payment.amount_paise) == (made["id"], 159800)


def test_a_checkout_with_two_vendors_is_one_razorpay_order_with_the_summed_amount(
    razorpay: FakeRazorpay,
) -> None:
    orders, _ = checkout(prices=(79900, 49900), quantity=1)
    assert len(orders) == 2

    intent = online_payment_start(orders)

    assert intent is not None
    assert intent.amount_paise == sum(o.total_paise for o in orders) == 129800
    assert len(razorpay.orders) == 1
    payments = Payment.objects.order_by("amount_paise")
    assert [p.amount_paise for p in payments] == [49900, 79900]
    assert {p.provider_order_id for p in payments} == {intent.razorpay_order_id}


def test_starting_twice_gives_the_same_intent_without_a_second_razorpay_order(
    razorpay: FakeRazorpay,
) -> None:
    orders, _ = checkout()
    first = online_payment_start(orders)
    again = online_payment_start(orders)
    assert again == first
    assert len(razorpay.orders) == 1
    assert Payment.objects.count() == 1


@pytest.mark.parametrize("failure", ["down", "refuse_orders"])
def test_if_razorpay_cannot_be_asked_the_orders_are_cancelled_and_the_stock_freed(
    razorpay: FakeRazorpay, failure: str
) -> None:
    orders, variants = checkout(quantity=3)
    assert Inventory.objects.get(pk=variants[0]).reserved == 3
    setattr(razorpay, failure, True)

    with pytest.raises(ApplicationError) as caught:
        online_payment_start(orders)

    assert code(caught) == "payment_unavailable"
    cancelled = reload(orders[0])
    assert (cancelled.status, cancelled.cancelled_by) == ("cancelled", "system")
    assert cancelled.cancel_reason == "Online payment could not be started"
    assert Inventory.objects.get(pk=variants[0]).reserved == 0
    assert not Payment.objects.exists()


def test_an_order_that_is_already_cancelled_needs_no_payment(razorpay: FakeRazorpay) -> None:
    user = customer()
    orders, _ = checkout(user)
    order_cancel(user, orders[0].pk)
    assert online_payment_start([reload(orders[0])]) is None
    assert razorpay.orders == []


def test_while_the_switch_is_off_online_is_refused_before_anything_is_touched(
    settings: Any,
) -> None:
    settings.ONLINE_PAYMENTS_ENABLED = False
    user = customer()
    _, variant_id = shop()
    cart_add(user, variant_id, 1)
    with pytest.raises(ApplicationError) as caught:
        order_place(
            user,
            address_id=AddressFactory.create(user=user).pk,
            payment_method="online",
            idempotency_key="k",
        )
    assert code(caught) == "online_payments_disabled"
    assert not Order.objects.exists()


def test_switched_on_but_without_keys_it_is_refused_before_stock_is_held(settings: Any) -> None:
    settings.ONLINE_PAYMENTS_ENABLED = True
    settings.USE_RAZORPAY = False
    user = customer()
    _, variant_id = shop()
    cart_add(user, variant_id, 1)
    with pytest.raises(ApplicationError) as caught:
        order_place(
            user,
            address_id=AddressFactory.create(user=user).pk,
            payment_method="online",
            idempotency_key="k",
        )
    assert code(caught) == "payment_unavailable"
    assert not StockReservation.objects.exists()


def test_the_stock_of_an_online_order_expires_after_the_payment_window(
    razorpay: FakeRazorpay,
) -> None:
    orders, _ = checkout()
    (held,) = StockReservation.objects.all()
    assert held.expires_at == orders[0].placed_at + timedelta(minutes=15)


# --- money arriving -----------------------------------------------------------------------


def test_a_captured_payment_marks_every_order_of_the_checkout_paid(
    razorpay: FakeRazorpay,
) -> None:
    orders, _ = checkout(prices=(79900, 49900), quantity=1)
    intent = online_payment_start(orders)
    assert intent is not None

    outcome = payment_captured(intent.razorpay_order_id, "pay_1", 129800, {"id": "pay_1"})

    assert outcome == "processed"
    for order in orders:
        after = reload(order)
        assert (after.status, after.payment_status, after.version) == ("placed", "paid", 2)
    assert {p.provider_payment_id for p in Payment.objects.all()} == {"pay_1"}
    assert {p.status for p in Payment.objects.all()} == {"paid"}
    assert OutboxEvent.objects.filter(type="payment.captured").count() == 2


def test_a_paid_online_order_can_be_confirmed_by_the_vendor(razorpay: FakeRazorpay) -> None:
    orders, _ = checkout()
    intent = online_payment_start(orders)
    assert intent is not None
    with pytest.raises(ApplicationError) as unpaid:
        order_confirm(orders[0].pk)
    assert code(unpaid) == "payment_pending"

    payment_captured(intent.razorpay_order_id, "pay_1", 159800, {})

    assert order_confirm(orders[0].pk).status == "confirmed"


def test_the_same_capture_twice_changes_nothing(razorpay: FakeRazorpay) -> None:
    orders, _ = checkout()
    intent = online_payment_start(orders)
    assert intent is not None
    payment_captured(intent.razorpay_order_id, "pay_1", 159800, {})
    version = reload(orders[0]).version
    assert payment_captured(intent.razorpay_order_id, "pay_1", 159800, {}) == "processed"
    assert reload(orders[0]).version == version
    assert OutboxEvent.objects.filter(type="payment.captured").count() == 1


def test_an_amount_that_is_not_what_was_asked_is_not_accepted(
    razorpay: FakeRazorpay, caplog: pytest.LogCaptureFixture
) -> None:
    orders, _ = checkout()
    intent = online_payment_start(orders)
    assert intent is not None
    with caplog.at_level(logging.ERROR):
        assert payment_captured(intent.razorpay_order_id, "pay_1", 100, {}) == "amount_mismatch"
        assert payment_captured(intent.razorpay_order_id, "pay_1", 159801, {}) == "amount_mismatch"
    assert reload(orders[0]).payment_status == "pending"
    assert Payment.objects.get().status == "pending"
    assert any("not accepted" in r.getMessage() for r in caplog.records)


def test_a_payment_for_an_order_we_never_made_is_reported_and_ignored(
    razorpay: FakeRazorpay, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.ERROR):
        assert payment_captured("order_nope", "pay_1", 100, {}) == "unknown_payment"
    assert any("unknown provider order" in r.getMessage() for r in caplog.records)


def test_money_that_arrives_after_the_order_was_cancelled_is_refunded_in_full(
    razorpay: FakeRazorpay,
    caplog: pytest.LogCaptureFixture,
    django_capture_on_commit_callbacks: Any,
) -> None:
    user = customer()
    orders, variants = checkout(user)
    intent = online_payment_start(orders)
    assert intent is not None
    order_cancel(user, orders[0].pk, "slow payment")  # the timer got there first

    with caplog.at_level(logging.ERROR), django_capture_on_commit_callbacks(execute=True):
        payment_captured(intent.razorpay_order_id, "pay_late", 159800, {})

    assert any("cancelled order" in r.getMessage() for r in caplog.records)  # someone is told
    after = reload(orders[0])
    assert (after.status, after.payment_status) == ("cancelled", "paid")
    refund = Refund.objects.get()
    assert (refund.amount_paise, refund.requested_by, refund.status) == (
        159800,
        "system",
        "pending",
    )
    # After the commit the task asked Razorpay to send the money back.
    (sent,) = razorpay.refunds
    assert (sent["payment_id"], sent["amount"]) == ("pay_late", 159800)
    assert Inventory.objects.get(pk=variants[0]).reserved == 0  # the stock stayed released


def test_a_failed_attempt_leaves_the_order_open_for_another_try(razorpay: FakeRazorpay) -> None:
    orders, _ = checkout()
    intent = online_payment_start(orders)
    assert intent is not None

    assert payment_failed(intent.razorpay_order_id, {"id": "pay_x"}) == "processed"

    assert reload(orders[0]).payment_status == "failed"
    assert reload(orders[0]).status == "placed"
    assert Payment.objects.get().status == "failed"
    # A later successful attempt on the same Razorpay order still works.
    Payment.objects.update(status="pending")  # (a retry reopens the payment row)
    Order.objects.update(payment_status="pending")
    assert payment_captured(intent.razorpay_order_id, "pay_ok", 159800, {}) == "processed"


# --- refunds through Razorpay -------------------------------------------------------------


def paid_online(razorpay: FakeRazorpay, **kwargs: Any) -> tuple[Order, str]:
    orders, _ = checkout(**kwargs)
    intent = online_payment_start(orders)
    assert intent is not None
    payment_captured(intent.razorpay_order_id, "pay_1", intent.amount_paise, {})
    return reload(orders[0]), "pay_1"


def test_a_refund_for_an_online_payment_is_sent_to_razorpay_after_the_commit(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    order, payment_id = paid_online(razorpay)

    with django_capture_on_commit_callbacks(execute=True):
        refund = refund_issue(order.pk, 50000, "damaged")

    (sent,) = razorpay.refunds
    assert (sent["payment_id"], sent["amount"]) == (payment_id, 50000)
    assert sent["notes"] == {"refund_id": str(refund.pk), "order_id": str(order.pk)}
    refund.refresh_from_db()
    assert (refund.provider_refund_id, refund.status) == (
        sent["id"],
        "pending",
    )  # waits for the webhook


def test_if_razorpay_says_processed_at_once_the_refund_is_finished(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    razorpay.refund_status = "processed"
    order, _ = paid_online(razorpay)
    with django_capture_on_commit_callbacks(execute=True):
        refund = refund_issue(order.pk, 159800, "all of it")
    refund.refresh_from_db()
    assert refund.status == "processed"
    assert reload(order).payment_status == "refunded"


def test_sending_a_refund_twice_sends_it_once(razorpay: FakeRazorpay) -> None:
    order, _ = paid_online(razorpay)
    refund = refund_issue(order.pk, 50000, "x")
    online_refund_send(refund.pk)
    online_refund_send(refund.pk)
    assert len(razorpay.refunds) == 1


def test_when_razorpay_is_down_the_refund_stays_pending_and_the_task_will_retry(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    order, _ = paid_online(razorpay)
    razorpay.down = True
    with django_capture_on_commit_callbacks(execute=True):
        refund = refund_issue(order.pk, 50000, "x")  # the task fails here and would retry
    refund.refresh_from_db()
    assert (refund.status, refund.provider_refund_id) == ("pending", "")

    with pytest.raises(RazorpayUnavailable):
        online_refund_send(refund.pk)  # this is the exception the Celery task retries on

    razorpay.down = False
    online_refund_send(refund.pk)
    refund.refresh_from_db()
    assert refund.provider_refund_id != ""
    assert len(razorpay.refunds) == 1


def test_a_refund_razorpay_refuses_is_marked_failed_and_reported(
    razorpay: FakeRazorpay,
    caplog: pytest.LogCaptureFixture,
    django_capture_on_commit_callbacks: Any,
) -> None:
    order, _ = paid_online(razorpay)
    razorpay.refuse_refunds = True
    with caplog.at_level(logging.ERROR), django_capture_on_commit_callbacks(execute=True):
        refund = refund_issue(order.pk, 50000, "x")
    refund.refresh_from_db()
    assert refund.status == "failed"
    assert any("refused refund" in r.getMessage() for r in caplog.records)
    assert refund_issue(order.pk, 159800, "can be asked again").status == "pending"


def test_a_refund_for_cash_never_goes_to_razorpay(razorpay: FakeRazorpay) -> None:
    from shazlo.orders.payments import payment_collect
    from shazlo.orders.tests.support import delivered_order

    order, _ = delivered_order(method="cod")
    payment_collect(order.pk, order.total_paise)
    refund_issue(order.pk, 1000, "x")
    assert razorpay.refunds == []


def test_cancelling_a_paid_online_order_sends_all_the_money_back_through_razorpay(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    orders, _ = checkout(user)
    intent = online_payment_start(orders)
    assert intent is not None
    payment_captured(intent.razorpay_order_id, "pay_1", 159800, {})

    with django_capture_on_commit_callbacks(execute=True):
        order_cancel(user, orders[0].pk)

    (sent,) = razorpay.refunds
    assert (sent["payment_id"], sent["amount"]) == ("pay_1", 159800)


def test_finishing_an_online_refund_marks_the_order_refunded(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    orders, _ = checkout(user)
    intent = online_payment_start(orders)
    assert intent is not None
    payment_captured(intent.razorpay_order_id, "pay_1", 159800, {})
    with django_capture_on_commit_callbacks(execute=True):
        order_cancel(user, orders[0].pk)
    refund = Refund.objects.get()

    refund_process(refund.pk, provider_refund_id=razorpay.refunds[0]["id"])

    after = reload(orders[0])
    assert (after.status, after.payment_status) == ("cancelled", "refunded")
