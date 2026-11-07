"""The order tables: what the database refuses, whatever the code above it does."""

import uuid
from collections.abc import Callable
from typing import Any

import pytest
from django.db import IntegrityError, connection, transaction
from django.db.models import ProtectedError

from shazlo.orders import models
from shazlo.orders.models import Inventory, Order, OrderItem, OutboxEvent, StockReservation
from shazlo.orders.states import (
    Actor,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    RefundStatus,
    ReservationStatus,
    ReturnStatus,
)
from shazlo.orders.tests.factories import (
    InventoryFactory,
    OrderFactory,
    OrderItemFactory,
    OrderStatusEventFactory,
    OutboxEventFactory,
    StockReservationFactory,
)

pytestmark = pytest.mark.django_db


def refused(make: Callable[[], Any]) -> None:
    """The database must reject this; the savepoint keeps the test's transaction usable."""
    with pytest.raises(IntegrityError), transaction.atomic():
        make()


# --- stock ----------------------------------------------------------------------------------


def test_the_factories_make_valid_rows() -> None:
    InventoryFactory.create()
    order = OrderFactory.create()
    OrderItemFactory.create(order=order)
    StockReservationFactory.create(order=order)
    OrderStatusEventFactory.create(order=order)
    OutboxEventFactory.create()
    assert order.status == "placed"
    assert order.payment_status == "pending"
    assert order.version == 1


def test_more_reserved_than_on_hand_is_refused() -> None:
    refused(lambda: InventoryFactory.create(on_hand=2, reserved=3))


def test_reserving_everything_is_fine() -> None:
    InventoryFactory.create(on_hand=2, reserved=2)


def test_stock_cannot_go_negative() -> None:
    refused(lambda: InventoryFactory.create(on_hand=-1, reserved=0))


def test_raising_reserved_past_on_hand_in_an_update_is_refused() -> None:
    row = InventoryFactory.create(on_hand=3, reserved=0)
    with pytest.raises(IntegrityError), transaction.atomic():
        Inventory.objects.filter(pk=row.pk).update(reserved=4)


# --- orders ---------------------------------------------------------------------------------


def test_an_order_whose_total_does_not_add_up_is_refused() -> None:
    refused(lambda: OrderFactory.create(total_paise=159801))
    refused(lambda: OrderFactory.create(delivery_fee_paise=4900))  # fee not in the total


def test_a_total_with_a_fee_and_a_discount_that_adds_up_is_fine() -> None:
    OrderFactory.create(delivery_fee_paise=4900, discount_paise=1000, total_paise=163700)


def test_commission_and_the_vendors_share_must_add_up_to_the_goods() -> None:
    refused(lambda: OrderFactory.create(vendor_net_paise=135831))
    refused(lambda: OrderFactory.create(commission_paise=23971))


def test_commission_cannot_exceed_the_goods() -> None:
    refused(
        lambda: OrderFactory.create(
            commission_paise=200000, vendor_net_paise=0, subtotal_paise=159800, total_paise=159800
        )
    )


def test_commission_above_100_percent_is_refused() -> None:
    refused(lambda: OrderFactory.create(commission_bps=10001))


@pytest.mark.parametrize("field", ["status", "payment_method", "payment_status"])
def test_an_unknown_status_or_method_is_refused(field: str) -> None:
    refused(lambda: OrderFactory.create(**{field: "nonsense"}))


def test_two_orders_cannot_share_a_number() -> None:
    OrderFactory.create(number="SHZ-2026-000777")
    refused(lambda: OrderFactory.create(number="SHZ-2026-000777"))


def test_a_repeated_checkout_key_cannot_make_a_second_order_for_the_same_vendor() -> None:
    first = OrderFactory.create()
    refused(
        lambda: OrderFactory.create(
            customer=first.customer,
            vendor_id=first.vendor_id,
            idempotency_key=first.idempotency_key,
        )
    )


def test_one_checkout_key_may_cover_several_vendors_and_other_people_may_reuse_a_key() -> None:
    first = OrderFactory.create()
    OrderFactory.create(  # the second vendor's part of the same checkout
        customer=first.customer,
        idempotency_key=first.idempotency_key,
        checkout_group_id=first.checkout_group_id,
    )
    OrderFactory.create(idempotency_key=first.idempotency_key)  # someone else, same key text


def test_the_state_of_a_new_order_is_placed_with_payment_pending() -> None:
    order = OrderFactory.create()
    assert (order.status, order.payment_status) == ("placed", "pending")
    assert order.placed_at is not None
    assert (
        order.confirmed_at is order.shipped_at is order.delivered_at is order.cancelled_at is None
    )


def test_an_account_with_orders_cannot_be_hard_deleted() -> None:
    order = OrderFactory.create()
    with pytest.raises(ProtectedError):
        order.customer.delete()


# --- items, reservations, history, outbox ---------------------------------------------------


def test_an_item_needs_a_quantity_from_1_to_20() -> None:
    refused(lambda: OrderItemFactory.create(quantity=0, line_total_paise=0))
    refused(lambda: OrderItemFactory.create(quantity=21, line_total_paise=79900 * 21))
    OrderItemFactory.create(quantity=20, line_total_paise=79900 * 20)


def test_an_item_whose_line_total_does_not_add_up_is_refused() -> None:
    refused(lambda: OrderItemFactory.create(line_total_paise=159801))


def test_a_variant_appears_once_per_order() -> None:
    item = OrderItemFactory.create()
    refused(lambda: OrderItemFactory.create(order=item.order, variant_id=item.variant_id))


def test_a_reservation_needs_a_positive_quantity_and_a_known_status() -> None:
    refused(lambda: StockReservationFactory.create(quantity=0))
    refused(lambda: StockReservationFactory.create(status="nonsense"))


def test_a_variant_is_reserved_once_per_order() -> None:
    held = StockReservationFactory.create()
    refused(lambda: StockReservationFactory.create(order=held.order, variant_id=held.variant_id))


def test_a_new_reservation_is_held_and_does_not_expire_by_default() -> None:
    held = StockReservationFactory.create()
    assert held.status == "held"
    assert held.expires_at is None


def test_deleting_an_order_takes_its_items_history_and_reservations_with_it() -> None:
    order = OrderFactory.create()
    OrderItemFactory.create(order=order)
    StockReservationFactory.create(order=order)
    OrderStatusEventFactory.create(order=order)
    order.delete()
    assert not OrderItem.objects.exists()
    assert not StockReservation.objects.exists()
    assert not models.OrderStatusEvent.objects.exists()


def test_an_outbox_event_starts_unpublished() -> None:
    event = OutboxEventFactory.create()
    assert event.published_at is None
    assert event.attempts == 0
    assert isinstance(event.id, uuid.UUID)
    assert OutboxEvent.objects.filter(published_at__isnull=True).count() == 1


# --- the model and the pure rules agree -----------------------------------------------------


@pytest.mark.parametrize(
    ("model", "field", "enum_class"),
    [
        (Order, "status", OrderStatus),
        (Order, "payment_method", PaymentMethod),
        (Order, "payment_status", PaymentStatus),
        (Order, "cancelled_by", Actor),
        (StockReservation, "status", ReservationStatus),
        (models.OrderStatusEvent, "to_status", OrderStatus),
        (models.OrderStatusEvent, "actor_type", Actor),
        (models.Payment, "method", PaymentMethod),
        (models.Payment, "status", PaymentStatus),
        (models.Refund, "status", RefundStatus),
        (models.Refund, "requested_by", Actor),
        (models.Return, "status", ReturnStatus),
    ],
)
def test_every_choice_in_the_model_is_a_state_the_pure_rules_know(
    model: Any, field: str, enum_class: Any
) -> None:
    allowed = {value for value, _ in model._meta.get_field(field).choices}
    assert allowed == {member.value for member in enum_class}


# --- the order number sequence ---------------------------------------------------------------


def test_the_order_number_sequence_exists_and_only_goes_up() -> None:
    with connection.cursor() as cursor:
        cursor.execute("SELECT nextval('order_number_seq')")
        first = cursor.fetchone()[0]  # type: ignore[index]
        cursor.execute("SELECT nextval('order_number_seq')")
        second = cursor.fetchone()[0]  # type: ignore[index]
    assert second == first + 1
    assert first >= 1


def test_the_hot_lookups_have_indexes() -> None:
    with connection.cursor() as cursor:
        found = connection.introspection.get_constraints(cursor, Order._meta.db_table)
    indexed = {tuple(info["columns"]) for info in found.values() if info["index"]}
    assert ("status", "placed_at") in indexed  # the timers
    assert ("customer_id", "placed_at") in indexed  # the order list
    assert ("vendor_id", "status") in indexed  # the vendor's view
