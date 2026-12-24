"""Regression tests from the independent review that need real threads or a real commit."""

import logging
import uuid
from collections.abc import Callable
from typing import Any

import pytest

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.checkout import order_place
from shazlo.orders.models import CartItem, Inventory, Order, Payment, Refund
from shazlo.orders.online import online_payment_start, online_refund_send, payment_captured
from shazlo.orders.services import cart_add
from shazlo.orders.tests.fake_razorpay import FakeRazorpay
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import customer, make_serviceable, place_order, shop
from shazlo.orders.transitions import order_cancel, order_confirm
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def online_order() -> Order:
    user = customer()
    _, variant_id = shop(price=79900)
    cart_add(user, variant_id, 2)
    (order,) = order_place(
        user,
        address_id=AddressFactory.create(user=user).pk,
        payment_method="online",
        idempotency_key=uuid.uuid4().hex,
    )
    return order


def test_four_starts_at_once_make_one_razorpay_order_and_one_payment(
    razorpay: FakeRazorpay,
) -> None:
    order = online_order()
    razorpay.order_delay = 0.4  # long enough for the other callers to arrive while it waits
    jobs: list[Callable[[], Any]] = [lambda: online_payment_start([order]) for _ in range(4)]

    results = in_parallel(jobs)

    assert all(r is not None and not isinstance(r, BaseException) for r in results), results
    assert len(set(results)) == 1  # every caller got the same intent
    assert len(razorpay.orders) == 1
    assert Payment.objects.count() == 1


def test_six_refund_tasks_at_once_send_one_refund(razorpay: FakeRazorpay) -> None:
    order = online_order()
    intent = online_payment_start([order])
    assert intent is not None
    payment_captured(intent.razorpay_order_id, "pay_1", order.total_paise, {})
    order_cancel(order.customer, order.pk)
    refund = Refund.objects.get()

    results = in_parallel([lambda: online_refund_send(refund.pk) for _ in range(6)])

    assert not any(isinstance(r, BaseException) for r in results), results
    assert len(razorpay.refunds) == 1
    refund.refresh_from_db()
    assert refund.provider_refund_id == razorpay.refunds[0]["id"]


def test_a_broker_that_is_down_at_commit_does_not_break_the_refund_or_the_cancel(
    razorpay: FakeRazorpay, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    order = online_order()
    intent = online_payment_start([order])
    assert intent is not None
    payment_captured(intent.razorpay_order_id, "pay_1", order.total_paise, {})

    def broker_down(*args: object, **kwargs: object) -> None:
        raise ConnectionError("the broker is down")

    monkeypatch.setattr("shazlo.orders.tasks.send_online_refund.delay", broker_down)
    monkeypatch.setattr("shazlo.orders.tasks.notify_order.delay", broker_down)

    with caplog.at_level(logging.ERROR):
        cancelled = order_cancel(order.customer, order.pk)  # must not raise after the commit

    assert cancelled.status == "cancelled"
    assert Order.objects.get(pk=order.pk).status == "cancelled"  # the commit stood
    refund = Refund.objects.get()
    assert (refund.status, refund.provider_refund_id) == ("pending", "")  # for the sweep to send
    assert razorpay.refunds == []


def test_a_lost_notification_does_not_stop_the_change_or_the_other_callbacks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    order, _ = place_order()

    def broker_down(*args: object, **kwargs: object) -> None:
        raise ConnectionError("the broker is down")

    monkeypatch.setattr("shazlo.orders.tasks.notify_order.delay", broker_down)

    assert order_confirm(order.pk).status == "confirmed"
    assert Order.objects.get(pk=order.pk).status == "confirmed"


# --- a payment that cannot be started (#171) ----------------------------------------------


def two_shops(user: Any, variants: list[uuid.UUID], key: str) -> list[Order]:
    for variant_id in variants:
        cart_add(user, variant_id, 1)
    return order_place(
        user,
        address_id=AddressFactory.create(user=user).pk,
        payment_method="online",
        idempotency_key=key,
    )


def test_four_failed_starts_at_once_fill_the_bag_once(razorpay: FakeRazorpay) -> None:
    order = online_order()
    razorpay.refuse_orders, razorpay.order_delay = True, 0.2

    results = in_parallel([lambda: online_payment_start([order]) for _ in range(4)])

    codes = [r.extra["code"] for r in results if isinstance(r, ApplicationError)]
    assert codes == ["payment_unavailable"] * 4, results
    assert CartItem.objects.get().quantity == 2
    order.refresh_from_db()
    assert order.status == "cancelled"


def test_giving_up_takes_turns_with_other_checkouts_of_the_same_products(
    razorpay: FakeRazorpay,
) -> None:
    """Each checkout has two orders, and gives their stock back in one go, while others take the
    same stock: whoever comes second waits, and nobody is thrown out by a deadlock."""
    variants = [shop(stock=500)[1] for _ in range(2)]
    razorpay.refuse_orders = True

    def shopper(turn: int) -> None:
        user = customer()
        for go in range(5):
            orders = two_shops(user, variants if turn % 2 else variants[::-1], f"k{go}")
            with pytest.raises(ApplicationError, match="not available"):
                online_payment_start(orders)
            CartItem.objects.filter(cart__user=user).delete()

    results = in_parallel([lambda turn=turn: shopper(turn) for turn in range(6)])  # type: ignore[misc]

    assert results == [None] * 6
    assert Order.objects.filter(status="cancelled").count() == 60
    assert not Inventory.objects.exclude(reserved=0).exists()


def test_paying_for_the_rest_from_two_phones_makes_one_payment(razorpay: FakeRazorpay) -> None:
    user = customer()
    dropped, kept = two_shops(user, [shop()[1] for _ in range(2)], "k")
    online_payment_start([dropped, kept])
    order_cancel(user, dropped.pk)
    razorpay.order_delay = 0.2

    results = in_parallel([lambda: online_payment_start([dropped, kept]) for _ in range(4)])

    assert len(set(results)) == 1 and results[0].amount_paise == kept.total_paise
    assert len(razorpay.orders) == 2


def test_both_payments_arriving_at_once_pay_the_order_once(razorpay: FakeRazorpay) -> None:
    user = customer()
    dropped, kept = two_shops(user, [shop()[1] for _ in range(2)], "k")
    both = online_payment_start([dropped, kept])
    order_cancel(user, dropped.pk)
    rest = online_payment_start([dropped, kept])
    assert both is not None and rest is not None

    results = in_parallel(
        [
            lambda: payment_captured(both.razorpay_order_id, "pay_both", both.amount_paise, {}),
            lambda: payment_captured(rest.razorpay_order_id, "pay_rest", rest.amount_paise, {}),
        ]
    )

    assert results == ["processed", "processed"]
    assert Payment.objects.filter(order=kept, status="paid").count() == 1
    assert Refund.objects.filter(order=kept).count() == 1
    kept.refresh_from_db()
    assert (kept.status, kept.payment_status) == ("placed", "paid")
