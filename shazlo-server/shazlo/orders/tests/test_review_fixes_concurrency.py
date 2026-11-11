"""Regression tests from the independent review that need real threads or a real commit."""

import logging
import uuid
from collections.abc import Callable
from typing import Any

import pytest

from shazlo.orders.checkout import order_place
from shazlo.orders.models import Order, Payment, Refund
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
