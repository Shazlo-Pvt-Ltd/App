"""Stock under real parallel load: many threads, one database, a barrier so they start together.

These are the tests behind "two buyers cannot both get the last unit". Each thread has its own
database connection and its own transaction, as separate requests do.
"""

import threading
import uuid
from collections.abc import Callable
from typing import Any

import pytest
from django.db import connection, transaction

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.inventory import stock_lock, stock_reserve
from shazlo.orders.models import Inventory, Order, StockReservation
from shazlo.orders.tests.factories import InventoryFactory, OrderFactory

# transaction=True: the threads must see rows the test created, so they are really committed.
pytestmark = pytest.mark.django_db(transaction=True)


def in_parallel(jobs: list[Callable[[], Any]]) -> list[Any]:
    """Run every job in its own thread, released together. A job's result, or the exception it
    raised, ends up at the same position in the returned list."""
    barrier = threading.Barrier(len(jobs))
    results: list[Any] = [None] * len(jobs)

    def run(index: int, job: Callable[[], Any]) -> None:
        try:
            barrier.wait(timeout=20)
            results[index] = job()
        except BaseException as error:  # noqa: BLE001 - the test inspects what happened
            results[index] = error
        finally:
            connection.close()

    threads = [threading.Thread(target=run, args=(i, job)) for i, job in enumerate(jobs)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    assert not any(thread.is_alive() for thread in threads), "a thread is stuck (deadlock?)"
    return results


def reserver(order: Order, wanted: dict[uuid.UUID, int]) -> Callable[[], str]:
    def job() -> str:
        with transaction.atomic():
            stock_reserve(order, wanted, stock_lock(wanted))
        return "reserved"

    return job


def test_eight_buyers_race_for_the_last_unit_and_exactly_one_gets_it() -> None:
    variant_id = InventoryFactory.create(on_hand=1).variant_id
    orders = [OrderFactory.create() for _ in range(8)]

    results = in_parallel([reserver(order, {variant_id: 1}) for order in orders])

    winners = [r for r in results if r == "reserved"]
    losers = [r for r in results if r != "reserved"]
    assert len(winners) == 1, results
    assert all(
        isinstance(e, ApplicationError) and e.extra["code"] == "stock_unavailable" for e in losers
    ), losers
    stock = Inventory.objects.get(pk=variant_id)
    assert (stock.on_hand, stock.reserved) == (1, 1)
    assert StockReservation.objects.filter(variant_id=variant_id).count() == 1


def test_twelve_buyers_for_five_units_sell_exactly_five() -> None:
    variant_id = InventoryFactory.create(on_hand=5).variant_id
    orders = [OrderFactory.create() for _ in range(12)]

    results = in_parallel([reserver(order, {variant_id: 1}) for order in orders])

    assert sum(1 for r in results if r == "reserved") == 5, results
    assert Inventory.objects.get(pk=variant_id).reserved == 5
    assert StockReservation.objects.count() == 5


def test_orders_that_want_the_same_variants_in_opposite_orders_do_not_deadlock() -> None:
    a = InventoryFactory.create(on_hand=3).variant_id
    b = InventoryFactory.create(on_hand=3).variant_id
    orders = [OrderFactory.create() for _ in range(8)]
    # Half ask for (a, b), half for (b, a): without a fixed lock order these wait on each other.
    jobs = [
        reserver(order, {a: 1, b: 1} if i % 2 == 0 else {b: 1, a: 1})
        for i, order in enumerate(orders)
    ]

    results = in_parallel(jobs)

    unexpected = [
        r
        for r in results
        if r != "reserved"
        and not (isinstance(r, ApplicationError) and r.extra["code"] == "stock_unavailable")
    ]
    assert not unexpected, unexpected
    assert sum(1 for r in results if r == "reserved") == 3
    assert Inventory.objects.get(pk=a).reserved == 3
    assert Inventory.objects.get(pk=b).reserved == 3


def test_a_failed_order_leaves_no_half_reservation_behind() -> None:
    plenty = InventoryFactory.create(on_hand=10).variant_id
    scarce = InventoryFactory.create(on_hand=1).variant_id
    orders = [OrderFactory.create() for _ in range(6)]

    # Every order wants one scarce unit and one plentiful unit; only one can have the scarce one.
    results = in_parallel([reserver(order, {plenty: 1, scarce: 1}) for order in orders])

    assert sum(1 for r in results if r == "reserved") == 1, results
    # The five that failed must not have kept their unit of the plentiful variant.
    assert Inventory.objects.get(pk=plenty).reserved == 1
    assert Inventory.objects.get(pk=scarce).reserved == 1
