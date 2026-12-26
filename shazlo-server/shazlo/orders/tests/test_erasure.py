"""A deleted account's orders keep the money and lose the person: the sweep blanks the name, phone,
address and note on them and tells the vendor-admin service (customer.deleted)."""

import json

import pytest

from shazlo.orders.erasure import BATCH, deleted_customers_erase
from shazlo.orders.models import CartItem, Order, OrderStatusEvent, OutboxEvent, Return
from shazlo.orders.returns import return_request
from shazlo.orders.services import cart_add
from shazlo.orders.tests.support import (
    customer,
    delivered_order,
    make_serviceable,
    place_order,
    shop,
)
from shazlo.orders.transitions import order_cancel
from shazlo.users.services import user_anonymise
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def blanked(order: Order) -> bool:
    order.refresh_from_db()
    return (
        order.customer_name == ""
        and order.customer_phone == ""
        and order.note == ""
        and set(order.address_snapshot.values()) == {""}
    )


def test_a_deleted_customers_orders_lose_their_personal_details() -> None:
    person = customer()
    first, _ = place_order(person)
    second, _ = place_order(person)
    Order.objects.filter(customer=person).update(note="Ring twice, ask for Dhruv")
    total, keys = first.total_paise, set(first.address_snapshot)
    user_anonymise(person)
    assert deleted_customers_erase() == 1
    assert blanked(first) and blanked(second)
    assert set(first.address_snapshot) == keys  # still reads as an address
    assert first.total_paise == total  # the money stays


def test_the_vendor_admin_service_is_told_once() -> None:
    person = customer()
    place_order(person)
    place_order(person)
    user_anonymise(person)
    deleted_customers_erase()
    deleted_customers_erase()
    (event,) = OutboxEvent.objects.filter(type="customer.deleted")
    assert event.aggregate_id == person.pk
    assert event.payload["customer_id"] == str(person.pk)


def test_live_customers_are_left_alone() -> None:
    order, _ = place_order()
    assert deleted_customers_erase() == 0
    order.refresh_from_db()
    assert order.customer_name != ""
    assert not OutboxEvent.objects.filter(type="customer.deleted").exists()


def test_a_deleted_customer_without_orders_needs_no_event() -> None:
    """The vendor side knows customers only through their orders."""
    user_anonymise(customer())
    assert deleted_customers_erase() == 0
    assert not OutboxEvent.objects.filter(type="customer.deleted").exists()


def test_an_order_that_slipped_in_after_the_erasure_is_erased_and_told_too() -> None:
    """Checkout refuses a deleted account (lock_person), so none should. The sweep works from the
    orders, so it would still erase one."""
    person = customer()
    place_order(person)
    user_anonymise(person)
    deleted_customers_erase()
    late, _ = place_order()
    Order.objects.filter(pk=late.pk).update(customer=person)
    assert deleted_customers_erase() == 1
    assert blanked(late)
    assert OutboxEvent.objects.filter(type="customer.deleted").count() == 2


def test_a_backlog_is_worked_off_over_several_runs() -> None:
    people = [customer() for _ in range(BATCH + 1)]
    for person in people:
        place_order(person)
        user_anonymise(person)
    assert deleted_customers_erase() == BATCH
    assert deleted_customers_erase() == 1
    assert deleted_customers_erase() == 0


def test_nothing_personal_is_left_in_events_history_returns_or_the_bag() -> None:
    person = customer()
    order, _ = delivered_order(person, returnable=True, return_window_days=7)
    return_request(person, order.pk, [i.pk for i in order.items.all()], "Call me on 98000 00000")
    open_order, _ = place_order(person)
    order_cancel(person, open_order.pk, "I moved to 12 New Lane")
    by_shop, _ = place_order(person)
    Order.objects.filter(pk=by_shop.pk).update(cancelled_by="vendor", cancel_reason="Out of stock")
    _, variant_id = shop()
    cart_add(person, variant_id, 1)
    name = order.customer_name

    user_anonymise(person)
    deleted_customers_erase()

    events = OutboxEvent.objects.filter(aggregate_id__in=[order.pk, open_order.pk])
    text = json.dumps([e.payload for e in events])
    assert name not in text and "98000" not in text and "New Lane" not in text
    placed = events.get(aggregate_id=order.pk, type="order.placed")
    assert placed.payload["customer_name"] == "" and set(placed.payload["address"].values()) == {""}
    assert not OrderStatusEvent.objects.filter(actor_type="customer").exclude(reason="").exists()
    assert set(Return.objects.values_list("reason", flat=True)) == {""}
    assert not CartItem.objects.filter(cart__user=person).exists()
    assert Order.objects.get(pk=open_order.pk).cancel_reason == ""
    assert Order.objects.get(pk=by_shop.pk).cancel_reason == "Out of stock"  # the shop's own words


def test_the_bag_of_a_deleted_guest_goes_too() -> None:
    guest = UserFactory.create()
    _, variant_id = shop()
    cart_add(guest, variant_id, 1)
    user_anonymise(guest)
    assert deleted_customers_erase() == 0
    assert not CartItem.objects.exists()
