"""The unpaid-online timer asks Razorpay before it cancels: an order that was paid after all
must never be cancelled."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from shazlo.integrations.razorpay import ProviderPayment
from shazlo.orders import timers
from shazlo.orders.checkout import order_place
from shazlo.orders.models import Inventory, Order, Payment, Refund
from shazlo.orders.online import online_payment_start, payment_captured
from shazlo.orders.services import cart_add
from shazlo.orders.tests.fake_razorpay import FakeRazorpay
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db

NOW = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)
MINUTE = timedelta(minutes=1)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def unpaid_online(age: timedelta, *, start_payment: bool = True) -> tuple[Order, str, uuid.UUID]:
    """An online order placed `age` before NOW, with its Razorpay order made."""
    user = customer()
    _, variant_id = shop()
    cart_add(user, variant_id, 2)
    (order,) = order_place(
        user,
        address_id=AddressFactory.create(user=user).pk,
        payment_method="online",
        idempotency_key=uuid.uuid4().hex,
    )
    provider_order = ""
    if start_payment:
        intent = online_payment_start([order])
        assert intent is not None
        provider_order = intent.razorpay_order_id
    Order.objects.filter(pk=order.pk).update(placed_at=NOW - age)
    return Order.objects.get(pk=order.pk), provider_order, variant_id


def reload(order: Order) -> Order:
    return Order.objects.get(pk=order.pk)


def test_an_unpaid_order_past_the_window_is_cancelled_when_razorpay_has_no_payment(
    razorpay: FakeRazorpay,
) -> None:
    order, _, variant_id = unpaid_online(20 * MINUTE)
    assert timers.cancel_unpaid_online(NOW) == 1
    assert reload(order).status == "cancelled"
    assert Inventory.objects.get(pk=variant_id).reserved == 0


def test_an_order_paid_after_all_is_recorded_and_not_cancelled(razorpay: FakeRazorpay) -> None:
    order, provider_order, variant_id = unpaid_online(20 * MINUTE)
    razorpay.payments[provider_order] = [
        ProviderPayment("pay_failed", provider_order, order.total_paise, "failed"),
        ProviderPayment("pay_late", provider_order, order.total_paise, "captured"),
    ]

    assert timers.cancel_unpaid_online(NOW) == 0

    after = reload(order)
    assert (after.status, after.payment_status) == ("placed", "paid")
    assert Payment.objects.get().provider_payment_id == "pay_late"
    assert Inventory.objects.get(pk=variant_id).reserved == 2  # still held for this order


def test_when_razorpay_cannot_be_asked_the_order_is_not_cancelled_yet(
    razorpay: FakeRazorpay,
) -> None:
    order, _, _ = unpaid_online(20 * MINUTE)
    razorpay.down = True
    assert timers.cancel_unpaid_online(NOW) == 0
    assert reload(order).status == "placed"  # it might have been paid: wait and ask again

    razorpay.down = False
    assert timers.cancel_unpaid_online(NOW) == 1
    assert reload(order).status == "cancelled"


def test_one_unreachable_check_does_not_hold_up_the_other_orders(razorpay: FakeRazorpay) -> None:
    first, _, _ = unpaid_online(20 * MINUTE)
    second, _, _ = unpaid_online(20 * MINUTE)

    original = razorpay.payments_of_order
    calls = {"n": 0}

    def flaky(provider_order_id: str) -> Any:
        calls["n"] += 1
        if calls["n"] == 1:
            razorpay.down = True
            try:
                return original(provider_order_id)
            finally:
                razorpay.down = False
        return original(provider_order_id)

    razorpay.payments_of_order = flaky  # type: ignore[method-assign]
    assert timers.cancel_unpaid_online(NOW) == 1  # one was skipped, the other cancelled
    assert sorted([reload(first).status, reload(second).status]) == ["cancelled", "placed"]


def test_an_order_whose_payment_attempt_failed_is_cancelled_after_the_window(
    razorpay: FakeRazorpay,
) -> None:
    order, _, _ = unpaid_online(20 * MINUTE)
    Order.objects.filter(pk=order.pk).update(payment_status="failed")
    assert timers.cancel_unpaid_online(NOW) == 1
    assert reload(order).status == "cancelled"


def test_an_order_whose_razorpay_order_was_never_made_is_cancelled(razorpay: FakeRazorpay) -> None:
    order, _, _ = unpaid_online(20 * MINUTE, start_payment=False)
    assert timers.cancel_unpaid_online(NOW) == 1
    assert reload(order).status == "cancelled"


def test_an_order_inside_the_window_is_not_even_looked_at(razorpay: FakeRazorpay) -> None:
    order, _, _ = unpaid_online(5 * MINUTE)
    razorpay.down = True  # would block a check, so the order must not be checked
    assert timers.cancel_unpaid_online(NOW) == 0
    assert reload(order).status == "placed"


def test_an_order_whose_money_needs_a_person_is_never_cancelled_as_unconfirmed(
    razorpay: FakeRazorpay,
) -> None:
    """The customer paid, but not the amount asked. The vendor never sees such an order as paid, so
    nobody confirms it, and the timer for unconfirmed orders cancelled it and kept the money."""
    order, provider_order, variant_id = unpaid_online(49 * 60 * MINUTE)
    razorpay.payments[provider_order] = [
        ProviderPayment("pay_odd", provider_order, order.total_paise + 1, "captured")
    ]

    assert timers.cancel_unpaid_online(NOW) == 0
    assert timers.cancel_unconfirmed(NOW) == 0

    assert reload(order).status == "placed"
    assert Inventory.objects.get(pk=variant_id).reserved == 2


def test_an_unpaid_online_order_is_not_cancelled_as_unconfirmed_while_razorpay_is_down(
    razorpay: FakeRazorpay,
) -> None:
    order, _, _ = unpaid_online(49 * 60 * MINUTE)
    razorpay.down = True
    assert timers.cancel_unpaid_online(NOW) == 0
    assert timers.cancel_unconfirmed(NOW) == 0
    assert reload(order).status == "placed"


@pytest.mark.parametrize("payment_status", ["pending", "failed"])
def test_an_unpaid_online_order_still_ends_through_its_own_timer(
    razorpay: FakeRazorpay, payment_status: str
) -> None:
    order, _, variant_id = unpaid_online(49 * 60 * MINUTE)
    Order.objects.filter(pk=order.pk).update(payment_status=payment_status)
    assert timers.cancel_unconfirmed(NOW) == 0
    assert timers.cancel_unpaid_online(NOW) == 1
    assert reload(order).status == "cancelled"
    assert Inventory.objects.get(pk=variant_id).reserved == 0


def test_a_paid_online_order_nobody_confirms_is_cancelled_and_refunded(
    razorpay: FakeRazorpay,
) -> None:
    order, provider_order, _ = unpaid_online(49 * 60 * MINUTE)
    payment_captured(provider_order, "pay_1", order.total_paise, {})
    assert timers.cancel_unconfirmed(NOW) == 1
    assert reload(order).status == "cancelled"
    assert Refund.objects.get().amount_paise == order.total_paise


def test_a_shop_is_reminded_about_an_online_order_only_once_its_money_is_in(
    razorpay: FakeRazorpay,
) -> None:
    order, provider_order, _ = unpaid_online(13 * 60 * MINUTE)
    assert timers.send_confirmation_reminders(NOW) == 0
    assert reload(order).reminder_sent_at is None

    payment_captured(provider_order, "pay_1", order.total_paise, {})
    assert timers.send_confirmation_reminders(NOW) == 1
