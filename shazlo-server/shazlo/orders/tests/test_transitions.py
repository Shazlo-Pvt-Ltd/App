"""Changing an order's status: cancel, confirm, ship, deliver."""

import uuid

import pytest

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Inventory, Order, OrderStatusEvent, OutboxEvent, StockReservation
from shazlo.orders.states import Actor, OrderStatus
from shazlo.orders.tests.support import customer, make_serviceable, place_order
from shazlo.orders.transitions import (
    order_cancel,
    order_cancel_by,
    order_confirm,
    order_deliver,
    order_move,
    order_ship,
)

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def code(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


def reload(order: Order) -> Order:
    return Order.objects.get(pk=order.pk)


def history(order: Order) -> list[tuple[str, str, str]]:
    return [
        (e.from_status, e.to_status, e.actor_type)
        for e in OrderStatusEvent.objects.filter(order=order)
    ]


def stock(variant_id: uuid.UUID) -> tuple[int, int]:
    row = Inventory.objects.get(pk=variant_id)
    return row.on_hand, row.reserved


# --- the customer cancels ---------------------------------------------------------------------


def test_the_customer_cancels_a_placed_order_and_the_stock_goes_back() -> None:
    user = customer()
    order, variant_id = place_order(user, quantity=3, stock=10)
    assert stock(variant_id) == (10, 3)

    cancelled = order_cancel(user, order.pk, "changed my mind")

    assert cancelled.status == "cancelled"
    assert (cancelled.cancelled_by, cancelled.cancel_reason) == ("customer", "changed my mind")
    assert cancelled.cancelled_at is not None
    assert cancelled.version == 2
    assert stock(variant_id) == (10, 0)
    assert StockReservation.objects.get().status == "released"
    assert history(order) == [("", "placed", "customer"), ("placed", "cancelled", "customer")]


def test_the_customer_can_still_cancel_once_it_is_confirmed() -> None:
    user = customer()
    order, variant_id = place_order(user)
    order_confirm(order.pk)
    assert order_cancel(user, order.pk).status == "cancelled"
    assert stock(variant_id) == (10, 0)


@pytest.mark.parametrize("step", ["ship", "deliver"])
def test_once_it_has_shipped_the_customer_cannot_cancel(step: str) -> None:
    user = customer()
    order, variant_id = place_order(user)
    order_confirm(order.pk)
    order_ship(order.pk)
    if step == "deliver":
        order_deliver(order.pk)
    before = history(order)

    with pytest.raises(ApplicationError) as caught:
        order_cancel(user, order.pk)

    assert code(caught) == "not_cancellable"
    assert reload(order).status == ("shipped" if step == "ship" else "delivered")
    assert history(order) == before
    assert stock(variant_id) == (8, 0)  # shipped for good: the units are not given back


def test_cancelling_twice_is_fine_and_frees_the_stock_only_once() -> None:
    user = customer()
    order, variant_id = place_order(user, quantity=2)
    order_cancel(user, order.pk)
    again = order_cancel(user, order.pk)
    assert again.status == "cancelled"
    assert again.version == 2  # nothing happened the second time
    assert len(history(order)) == 2
    assert stock(variant_id) == (10, 0)
    assert OutboxEvent.objects.filter(type="order.status_changed").count() == 1


def test_someone_elses_order_looks_like_one_that_does_not_exist() -> None:
    order, variant_id = place_order()
    with pytest.raises(ApplicationError) as caught:
        order_cancel(customer(), order.pk)
    assert code(caught) == "not_found"
    assert reload(order).status == "placed"
    assert stock(variant_id) == (10, 2)


def test_an_unknown_order_is_not_found() -> None:
    with pytest.raises(ApplicationError) as caught:
        order_cancel(customer(), uuid.uuid4())
    assert code(caught) == "not_found"


def test_a_reason_cannot_be_enormous() -> None:
    user = customer()
    order, _ = place_order(user)
    with pytest.raises(ApplicationError) as caught:
        order_cancel(user, order.pk, "x" * 201)
    assert code(caught) == "validation_error"
    assert reload(order).status == "placed"


# --- vendor and admin -------------------------------------------------------------------------


def test_the_vendor_confirms_ships_and_the_admin_delivers() -> None:
    order, variant_id = place_order(quantity=2, stock=10)
    vendor = order.vendor_id

    confirmed = order_confirm(order.pk, vendor_id=vendor)
    assert (confirmed.status, confirmed.version) == ("confirmed", 2)
    assert confirmed.confirmed_at is not None
    assert stock(variant_id) == (10, 2)  # still held

    shipped = order_ship(order.pk, vendor_id=vendor, courier="Delhivery", tracking_ref="DL123")
    assert (shipped.status, shipped.courier, shipped.tracking_ref) == (
        "shipped",
        "Delhivery",
        "DL123",
    )
    assert shipped.shipped_at is not None
    assert stock(variant_id) == (8, 0)  # off the shelf for good
    assert StockReservation.objects.get().status == "committed"

    admin = uuid.uuid4()
    delivered = order_deliver(order.pk, actor_id=admin)
    assert (delivered.status, delivered.version) == ("delivered", 4)
    assert delivered.delivered_at is not None
    assert history(order) == [
        ("", "placed", "customer"),
        ("placed", "confirmed", "vendor"),
        ("confirmed", "shipped", "vendor"),
        ("shipped", "delivered", "admin"),
    ]
    assert OrderStatusEvent.objects.filter(order=order).last().actor_id == admin  # type: ignore[union-attr]


def test_a_vendor_can_only_act_on_its_own_orders() -> None:
    order, _ = place_order()
    with pytest.raises(ApplicationError) as caught:
        order_confirm(order.pk, vendor_id=uuid.uuid4())
    assert code(caught) == "not_found"
    assert reload(order).status == "placed"


def test_confirming_twice_returns_the_order_and_writes_one_event() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    again = order_confirm(order.pk)
    assert (again.status, again.version) == ("confirmed", 2)
    assert len(history(order)) == 2


def test_a_customer_cannot_confirm_ship_or_deliver() -> None:
    order, _ = place_order()
    for target in (OrderStatus.CONFIRMED, OrderStatus.SHIPPED, OrderStatus.DELIVERED):
        with pytest.raises(ApplicationError) as caught:
            order_move(order.pk, target, Actor.CUSTOMER)
        assert code(caught) == "invalid_transition"
    assert reload(order).status == "placed"


def test_moves_that_skip_a_step_are_refused_and_say_where_the_order_is() -> None:
    order, _ = place_order()
    with pytest.raises(ApplicationError) as caught:
        order_ship(order.pk)  # not confirmed yet
    assert caught.value.extra == {"code": "invalid_transition", "from": "placed", "to": "shipped"}
    with pytest.raises(ApplicationError):
        order_deliver(order.pk)


def test_from_a_fresh_order_a_vendor_may_only_confirm_or_cancel() -> None:
    allowed = {OrderStatus.CONFIRMED, OrderStatus.CANCELLED}
    for target in OrderStatus:
        if target is OrderStatus.PLACED:
            continue
        order, _ = place_order()
        if target in allowed:
            assert order_move(order.pk, target, Actor.VENDOR, reason="x").status == target.value
        else:
            with pytest.raises(ApplicationError):
                order_move(order.pk, target, Actor.VENDOR)
            assert reload(order).status == "placed"


def test_a_cancelled_order_can_go_nowhere() -> None:
    user = customer()
    order, _ = place_order(user)
    order_cancel(user, order.pk)
    for target in OrderStatus:
        if target is OrderStatus.CANCELLED:
            continue
        for actor in Actor:
            with pytest.raises(ApplicationError):
                order_move(order.pk, target, actor)


def test_an_online_order_cannot_be_confirmed_until_it_is_paid() -> None:
    order, _ = place_order(method="cod")
    Order.objects.filter(pk=order.pk).update(payment_method="online", payment_status="pending")
    with pytest.raises(ApplicationError) as caught:
        order_confirm(order.pk)
    assert code(caught) == "payment_pending"
    assert reload(order).status == "placed"

    Order.objects.filter(pk=order.pk).update(payment_status="paid")
    assert order_confirm(order.pk).status == "confirmed"


# --- cancel by the vendor, an admin or a timer ----------------------------------------------


def test_a_vendor_or_admin_cancel_needs_a_reason_and_is_recorded() -> None:
    order, variant_id = place_order(quantity=2)
    with pytest.raises(ApplicationError) as caught:
        order_cancel_by(order.pk, actor=Actor.VENDOR, reason="  ")
    assert code(caught) == "validation_error"

    cancelled = order_cancel_by(
        order.pk, actor=Actor.VENDOR, reason="out of fabric", vendor_id=order.vendor_id
    )
    assert (cancelled.status, cancelled.cancelled_by, cancelled.cancel_reason) == (
        "cancelled",
        "vendor",
        "out of fabric",
    )
    assert stock(variant_id) == (10, 0)


def test_the_system_may_cancel_a_placed_order_but_not_a_confirmed_one() -> None:
    placed, _ = place_order()
    assert order_cancel_by(placed.pk, actor=Actor.SYSTEM, reason="no answer").status == "cancelled"
    confirmed, _ = place_order()
    order_confirm(confirmed.pk)
    with pytest.raises(ApplicationError) as caught:
        order_cancel_by(confirmed.pk, actor=Actor.SYSTEM, reason="no answer")
    assert code(caught) == "invalid_transition"


def test_the_customer_does_not_use_the_vendor_cancel() -> None:
    order, _ = place_order()
    with pytest.raises(ValueError):
        order_cancel_by(order.pk, actor=Actor.CUSTOMER, reason="x")


# --- history, versions and the outbox -----------------------------------------------------------


def test_versions_count_up_and_every_move_writes_one_outbox_fact_with_that_version() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    order_ship(order.pk)
    facts = list(OutboxEvent.objects.filter(aggregate_id=order.pk).order_by("version"))
    assert [(f.type, f.version) for f in facts] == [
        ("order.placed", 1),
        ("order.status_changed", 2),
        ("order.status_changed", 3),
    ]
    assert [f.payload["status"] for f in facts] == ["placed", "confirmed", "shipped"]


def test_a_refused_move_leaves_no_trace() -> None:
    order, variant_id = place_order()
    with pytest.raises(ApplicationError):
        order_ship(order.pk)
    after = reload(order)
    assert (after.status, after.version) == ("placed", 1)
    assert len(history(order)) == 1
    assert OutboxEvent.objects.count() == 1
    assert stock(variant_id) == (10, 2)


def test_a_failure_while_moving_rolls_the_whole_move_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = customer()
    order, variant_id = place_order(user, quantity=2)

    def boom(*args: object, **kwargs: object) -> None:
        raise RuntimeError("the outbox write fails")

    monkeypatch.setattr("shazlo.orders.transitions.outbox_add", boom)
    with pytest.raises(RuntimeError):
        order_cancel(user, order.pk)

    after = reload(order)
    assert (after.status, after.version) == ("placed", 1)
    assert stock(variant_id) == (10, 2)  # the stock release was rolled back with it
    assert StockReservation.objects.get().status == "held"


def test_a_delivery_note_is_kept_in_the_orders_history() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    order_ship(order.pk)
    order_deliver(order.pk, actor_id=uuid.uuid4(), note="left with the security guard")
    event = order.events.get(to_status="delivered")
    assert event.reason == "left with the security guard"
