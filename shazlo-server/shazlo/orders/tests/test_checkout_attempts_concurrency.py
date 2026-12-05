"""Checkout attempts under real parallel load: separate threads, separate connections."""

from datetime import timedelta
from functools import partial
from typing import Any

import pytest

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.attempts import (
    checkout_attempts_expire,
    checkout_cancel,
    checkout_confirm,
    checkout_start,
)
from shazlo.orders.models import CheckoutAttempt, Inventory, Order
from shazlo.orders.services import cart_add
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.users.models import Address, User
from shazlo.users.tests.factories import AddressFactory

# Threads must see committed rows.
pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def shopper(quantity: int = 2, stock: int = 10) -> tuple[User, Address]:
    user = customer()
    _, variant_id = shop(stock=stock)
    cart_add(user, variant_id, quantity)
    return user, AddressFactory.create(user=user)


def started(user: User, address: Address, key: str = "k") -> CheckoutAttempt:
    return checkout_start(user, address_id=address.pk, payment_method="cod", idempotency_key=key)


def is_closed(result: Any, status: str) -> bool:
    return (
        isinstance(result, ApplicationError)
        and result.extra["code"] == "attempt_closed"
        and result.extra["status"] == status
    )


def test_one_attempt_confirmed_six_times_at_once_places_one_set_of_orders() -> None:
    user, address = shopper(quantity=2)
    attempt = started(user, address)

    results = in_parallel([lambda: checkout_confirm(user, attempt.pk) for _ in range(6)])

    assert all(isinstance(r, tuple) for r in results), results
    (order,) = Order.objects.all()
    assert {tuple(o.pk for o in orders) for _, orders in results} == {(order.pk,)}
    assert Inventory.objects.get().reserved == 2


def test_a_confirm_racing_a_cancel_either_places_or_is_fenced_never_both() -> None:
    for _ in range(5):
        user, address = shopper()
        attempt = started(user, address)

        confirmed, cancelled = in_parallel(
            [
                partial(checkout_confirm, user, attempt.pk),
                partial(checkout_cancel, user, attempt.pk),
            ]
        )

        attempt.refresh_from_db()
        placed = Order.objects.filter(customer=user).count()
        if attempt.status == "committed":
            assert isinstance(confirmed, tuple)
            assert cancelled.status == "committed"  # the fence reports the commit
            assert placed == 1
        else:
            assert (attempt.status, attempt.reason) == ("cancelled", "cancelled_by_customer")
            assert is_closed(confirmed, "cancelled"), confirmed
            assert placed == 0


def test_a_start_racing_a_confirm_never_leaves_a_placed_cart_open() -> None:
    for _ in range(5):
        user, address = shopper()
        first = started(user, address, key="first")

        confirmed, restarted = in_parallel(
            [
                partial(checkout_confirm, user, first.pk),
                partial(started, user, address, key="second"),
            ]
        )

        first.refresh_from_db()
        if first.status == "committed":
            # The cart became orders first, so the new start found it empty.
            assert isinstance(confirmed, tuple)
            assert isinstance(restarted, ApplicationError), restarted
            assert restarted.extra["code"] == "cart_empty"
        else:
            assert (first.status, first.reason) == ("cancelled", "superseded")
            assert is_closed(confirmed, "cancelled"), confirmed
            assert isinstance(restarted, CheckoutAttempt)
            assert not Order.objects.filter(customer=user).exists()


def test_starts_with_different_keys_at_once_leave_exactly_one_open_attempt() -> None:
    user, address = shopper()

    results = in_parallel([partial(started, user, address, key=f"k{i}") for i in range(6)])

    assert all(isinstance(r, CheckoutAttempt) for r in results), results
    assert CheckoutAttempt.objects.filter(customer=user).count() == 6
    assert CheckoutAttempt.objects.filter(customer=user, status="open").count() == 1


def test_the_same_start_sent_six_times_at_once_makes_one_attempt() -> None:
    user, address = shopper()

    results = in_parallel([lambda: started(user, address, key="same") for _ in range(6)])

    assert {r.pk for r in results} == {CheckoutAttempt.objects.get().pk}


def test_the_sweep_racing_a_confirm_never_expires_an_attempt_that_placed_orders() -> None:
    for _ in range(5):
        user, address = shopper()
        attempt = started(user, address)
        deadline = attempt.expires_at

        confirmed, swept = in_parallel(
            [
                partial(checkout_confirm, user, attempt.pk, now=deadline - timedelta(seconds=1)),
                partial(checkout_attempts_expire, now=deadline + timedelta(seconds=1)),
            ]
        )

        assert not isinstance(swept, BaseException), swept
        attempt.refresh_from_db()
        placed = Order.objects.filter(customer=user).exists()
        if attempt.status == "committed":
            assert isinstance(confirmed, tuple), confirmed
            assert (placed, swept) == (True, 0)
        else:
            assert (attempt.status, attempt.reason) == ("expired", "expired")
            assert is_closed(confirmed, "expired"), confirmed
            assert (placed, swept) == (False, 1)
