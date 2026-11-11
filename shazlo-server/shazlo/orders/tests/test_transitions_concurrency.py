"""Order changes under parallel load: whoever is second finds what the first one left."""

import uuid
from collections.abc import Callable
from typing import Any

import pytest

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Inventory, Order, OrderStatusEvent, OutboxEvent, StockReservation
from shazlo.orders.states import Actor
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import customer, make_serviceable, place_order, shop
from shazlo.orders.transitions import (
    order_cancel,
    order_cancel_by,
    order_confirm,
    order_ship,
)
from shazlo.users.models import User

pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def confirm_job(order: Order) -> Callable[[], Order]:
    return lambda: order_confirm(order.pk)


def ship_job(order: Order) -> Callable[[], Order]:
    return lambda: order_ship(order.pk)


def cancel_job(user: User, order: Order) -> Callable[[], Order]:
    return lambda: order_cancel(user, order.pk)


def timer_cancel_job(order: Order) -> Callable[[], Order]:
    return lambda: order_cancel_by(order.pk, actor=Actor.SYSTEM, reason="no answer")


def refused(result: Any) -> bool:
    return isinstance(result, ApplicationError)


def stock(variant_id: uuid.UUID) -> tuple[int, int]:
    row = Inventory.objects.get(pk=variant_id)
    return row.on_hand, row.reserved


def versions(order: Order) -> list[int]:
    return sorted(
        OutboxEvent.objects.filter(aggregate_id=order.pk).values_list("version", flat=True)
    )


def test_the_timer_and_the_vendor_race_to_cancel_or_confirm_an_unconfirmed_order() -> None:
    """The case from the design notes: the 48-hour timer cancels at the very moment the vendor
    confirms. Either result is fine, but never both, and the stock is freed exactly once."""
    for _ in range(4):  # a few rounds: the interleaving differs from run to run
        order, variant_id = place_order(quantity=2, stock=10)
        results = in_parallel(
            [
                confirm_job(order),
                timer_cancel_job(order),
            ]
        )
        final = Order.objects.get(pk=order.pk)
        confirm_result, cancel_result = results

        if final.status == "cancelled":
            # Either the timer won outright (the confirm was refused), or the confirm came
            # first and the timer... may not cancel a confirmed order, so this is the first case.
            assert refused(confirm_result) or confirm_result.status == "confirmed"
            assert not refused(cancel_result)
            assert stock(variant_id) == (10, 0)
        else:
            assert final.status == "confirmed"
            assert refused(cancel_result)  # the timer may not cancel a confirmed order
            assert stock(variant_id) == (10, 2)  # still held
        # Whatever happened, the history is a straight line with no repeated version.
        assert versions(order) == list(range(1, final.version + 1))
        assert OrderStatusEvent.objects.filter(order=order).count() == final.version


def test_the_customer_cancels_while_the_vendor_ships_an_order_ends_up_one_way_or_the_other() -> (
    None
):
    for _ in range(4):
        user = customer()
        order, variant_id = place_order(user, quantity=3, stock=10)
        order_confirm(order.pk)

        results = in_parallel(
            [
                ship_job(order),
                cancel_job(user, order),
            ]
        )
        ship_result, cancel_result = results
        final = Order.objects.get(pk=order.pk)
        reservation = StockReservation.objects.get(order=order)

        if final.status == "shipped":
            assert not refused(ship_result) and refused(cancel_result)
            assert reservation.status == "committed"
            assert stock(variant_id) == (7, 0)  # three left the shelf
        else:
            assert final.status == "cancelled"
            assert not refused(cancel_result) and refused(ship_result)
            assert reservation.status == "released"
            assert stock(variant_id) == (10, 0)  # three went back on sale
        assert versions(order) == list(range(1, final.version + 1))


def test_five_cancels_at_once_free_the_stock_once_and_write_one_event() -> None:
    user = customer()
    order, variant_id = place_order(user, quantity=4, stock=10)

    results = in_parallel([cancel_job(user, order) for _ in range(5)])

    assert not any(refused(r) or isinstance(r, BaseException) for r in results), results
    assert stock(variant_id) == (10, 0)
    assert Order.objects.get(pk=order.pk).version == 2
    assert OrderStatusEvent.objects.filter(order=order).count() == 2
    assert OutboxEvent.objects.filter(type="order.status_changed").count() == 1


def test_orders_for_the_same_variant_cancelled_and_shipped_together_keep_the_stock_straight() -> (
    None
):
    """Six orders of one unit each share one variant. Three are cancelled and three shipped at
    the same moment: no deadlock, and the shelf ends up exactly where the arithmetic says."""
    _, variant_id = shop(stock=10)
    users = [customer() for _ in range(6)]
    orders = [place_order(u, quantity=1, variant_id=variant_id)[0] for u in users]
    for order in orders[3:]:
        order_confirm(order.pk)
    assert stock(variant_id) == (10, 6)

    jobs: list[Callable[[], Any]] = [
        *[cancel_job(u, o) for u, o in zip(users[:3], orders[:3], strict=True)],
        *[ship_job(o) for o in orders[3:]],
    ]
    results = in_parallel(jobs)

    assert all(not isinstance(r, BaseException) for r in results), results
    assert [Order.objects.get(pk=o.pk).status for o in orders] == ["cancelled"] * 3 + [
        "shipped"
    ] * 3
    assert stock(variant_id) == (7, 0)  # three shipped for good, three given back
