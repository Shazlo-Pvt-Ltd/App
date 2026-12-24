"""Account deletion racing a checkout: real threads, separate connections.

A checkout request is let in by current_user, a plain read, and only then locks the person's
row. If the account is deleted in between, the checkout waits for the deletion's lock and must
not place an order once it gets the row.
"""

import threading
import time
from collections.abc import Callable
from functools import partial
from typing import Any

import pytest
from django.db import connection

from shazlo.auth import services as auth_services
from shazlo.auth.identity import InvalidToken
from shazlo.auth.services import delete_account
from shazlo.auth.tests.firebase_support import identity, new_uid
from shazlo.orders.attempts import checkout_confirm, checkout_start
from shazlo.orders.checkout import order_place
from shazlo.orders.models import Order
from shazlo.orders.services import cart_add
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import make_serviceable, shop
from shazlo.users.models import Address, User
from shazlo.users.services import user_anonymise
from shazlo.users.tests.factories import AddressFactory, UserFactory

# Threads must see committed rows.
pytestmark = pytest.mark.django_db(transaction=True)

WAIT_SECONDS = 10
POLL_SECONDS = 0.01


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def shopper(uid: str) -> tuple[User, Address]:
    user = UserFactory.create(is_guest=False, external_auth_id=uid)
    _, variant_id = shop()
    cart_add(user, variant_id, 1)
    return user, AddressFactory.create(user=user)


def confirm(user: User, address: Address) -> Callable[[], Any]:
    attempt = checkout_start(user, address_id=address.pk, payment_method="cod", idempotency_key="k")
    return partial(checkout_confirm, user, attempt.pk)


def place(user: User, address: Address) -> Callable[[], Any]:
    return partial(
        order_place, user, address_id=address.pk, payment_method="cod", idempotency_key="k"
    )


def wait_until_another_connection_waits_for_this_one() -> None:
    # pg_locks, not pg_stat_activity: inside a transaction pg_stat_activity is a snapshot taken
    # at its first read, so a wait that starts later would never show.
    deadline = time.monotonic() + WAIT_SECONDS
    with connection.cursor() as cursor:
        while time.monotonic() < deadline:
            cursor.execute(
                "SELECT EXISTS (SELECT 1 FROM pg_locks"
                " WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid)))"
            )
            row = cursor.fetchone()
            if row is not None and row[0]:
                return
            time.sleep(POLL_SECONDS)
    raise AssertionError("the checkout never waited for the deletion's lock")


def deletion_holds_the_row_until_the_checkout_waits(
    monkeypatch: pytest.MonkeyPatch,
) -> threading.Event:
    """The losing order of the race, every time: the deletion locks and anonymises the row, and
    commits only once the checkout is blocked on that lock. Returns the event set once the
    deletion holds the row, for the checkout to wait on before it starts."""
    holding = threading.Event()

    def anonymise_and_hold(user: User) -> None:
        user_anonymise(user)
        holding.set()
        wait_until_another_connection_waits_for_this_one()

    monkeypatch.setattr(auth_services, "user_anonymise", anonymise_and_hold)
    return holding


def once_set(event: threading.Event, job: Callable[[], Any]) -> Callable[[], Any]:
    def run() -> Any:
        if not event.wait(timeout=WAIT_SECONDS):
            raise AssertionError("the deletion never locked the row")
        return job()

    return run


@pytest.mark.parametrize("checkout", [confirm, place], ids=["checkoutConfirm", "orderPlace"])
def test_a_checkout_that_waited_for_an_account_deletion_places_no_order_after_it(
    monkeypatch: pytest.MonkeyPatch,
    checkout: Callable[[User, Address], Callable[[], Any]],
) -> None:
    uid = new_uid()
    user, address = shopper(uid)
    job = checkout(user, address)  # `user` is the row as current_user read it, still active
    holding = deletion_holds_the_row_until_the_checkout_waits(monkeypatch)

    deleted, placed = in_parallel(
        [partial(delete_account, identity(uid=uid), user.pk), once_set(holding, job)]
    )

    assert deleted is None, deleted
    assert User.objects.get(pk=user.pk).deleted_at is not None
    # The deletion committed before the checkout got the row, so any order at all would have
    # been placed after deleted_at.
    assert not Order.objects.filter(customer=user).exists()
    assert isinstance(placed, InvalidToken), placed
    assert placed.extra["reason"] == "account_deleted"
