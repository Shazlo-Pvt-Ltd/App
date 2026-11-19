"""Bulk stock counts racing each other and checkout, on real connections.

Checkout locks the stock rows of a cart in ascending variant id order. A bulk call used to lock
its rows one at a time in the caller's order and hold them to the end, so two legal calls with
the rows `[low, high]` and `[high, low]` deadlocked, and so did a bulk call and a checkout that
shared two variants. Postgres breaks such a cycle by killing one transaction, which here was a 500
for a perfectly legal request.

Each test makes the interleaving certain instead of likely: a hook holds every call for half a
second after its first row, long enough for the other call to take the row it takes first. Under
the old code both deadlock every time. A hung thread fails the test (the helper joins with a
timeout, and every barrier has one) instead of hanging the suite.
"""

import threading
import time
import uuid
from typing import Any

import pytest
from django.db import OperationalError, transaction
from django.test import Client

from shazlo.api.internal import stock_commands
from shazlo.api.tests.internal_support import VENDOR_USER, as_vendor, command
from shazlo.orders.checkout import order_place
from shazlo.orders.inventory import stock_lock
from shazlo.orders.models import Inventory, Order
from shazlo.orders.services import cart_add
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.users.tests.factories import AddressFactory

pytestmark = [
    pytest.mark.django_db(transaction=True),
    pytest.mark.usefixtures("internal_secret"),
]

BULK = "/internal/v1/inventory/bulk"
HOLD_SECONDS = 0.5


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def two_variants_of_one_vendor() -> tuple[uuid.UUID, uuid.UUID, uuid.UUID]:
    """The vendor, then its two variants, lowest id first (the order checkout locks them in)."""
    product, first = shop(stock=10)
    _, second = shop(stock=10, vendor_id=product.vendor_id)
    assert product.vendor_id is not None
    low, high = sorted([first, second])
    return product.vendor_id, low, high


def hold_after_the_first_row(monkeypatch: pytest.MonkeyPatch, *, wait: Any = None) -> None:
    """Make each bulk call stop for a moment after its first row, holding what it has locked."""
    real = stock_commands.stock_set
    seen = threading.local()

    def stock_set_then_hold(*args: Any, **kwargs: Any) -> Any:
        row = real(*args, **kwargs)
        if not getattr(seen, "held", False):
            seen.held = True
            if wait is not None:
                wait()
            time.sleep(HOLD_SECONDS)
        return row

    monkeypatch.setattr(stock_commands, "stock_set", stock_set_then_hold)


def bulk(vendor: uuid.UUID, order: list[uuid.UUID], key: str) -> Any:
    rows = [{"variant_id": str(v), "on_hand": 7, "expected_version": 1} for v in order]
    return command(
        Client(raise_request_exception=False),
        "POST",
        BULK,
        as_vendor(vendor, rows=rows),
        actor=VENDOR_USER,
        key=key,
    )


def test_two_bulk_calls_with_the_rows_in_opposite_orders_do_not_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    vendor, low, high = two_variants_of_one_vendor()
    hold_after_the_first_row(monkeypatch)

    results = in_parallel(
        [lambda: bulk(vendor, [low, high], "k-up"), lambda: bulk(vendor, [high, low], "k-down")]
    )

    statuses = [getattr(r, "status_code", repr(r)) for r in results]
    assert statuses == [200, 200], statuses
    # One call went first and counted both rows; the other found both versions moved on.
    outcomes = {tuple(r["ok"] for r in call.json()["results"]) for call in results}
    assert outcomes == {(True, True), (False, False)}


def test_a_bulk_call_cannot_make_a_checkout_fail_with_a_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The checkout's own step: lock the cart's stock rows in ascending order, in a transaction.
    The bulk call asks for the rows highest first."""
    vendor, low, high = two_variants_of_one_vendor()
    meeting = threading.Barrier(2, timeout=10)
    hold_after_the_first_row(monkeypatch, wait=meeting.wait)

    def checkout_step() -> str:
        meeting.wait()  # the bulk call has locked what it needs and is holding it
        try:
            with transaction.atomic():
                stock_lock([low, high])
        except OperationalError as error:
            return f"checkout failed: {str(error).splitlines()[0]}"
        return "checkout ok"

    bulk_result, checkout_result = in_parallel(
        [lambda: bulk(vendor, [high, low], "k-bulk"), checkout_step]
    )

    assert checkout_result == "checkout ok", (checkout_result, bulk_result)
    assert getattr(bulk_result, "status_code", None) == 200


def test_a_real_checkout_and_a_bulk_call_over_the_same_two_variants_do_not_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    vendor, low, high = two_variants_of_one_vendor()
    user = customer()
    cart_add(user, low, 1)
    cart_add(user, high, 1)
    address = AddressFactory.create(user=user)
    hold_after_the_first_row(monkeypatch)

    def checkout() -> Any:
        return order_place(
            user, address_id=address.pk, payment_method="cod", idempotency_key=uuid.uuid4().hex
        )

    bulk_result, checkout_result = in_parallel([lambda: bulk(vendor, [high, low], "k-b"), checkout])

    assert not isinstance(checkout_result, BaseException), checkout_result
    assert getattr(bulk_result, "status_code", None) == 200
    assert Order.objects.count() == 1
    assert Inventory.objects.get(pk=low).reserved == 1
    assert Inventory.objects.get(pk=high).reserved == 1
