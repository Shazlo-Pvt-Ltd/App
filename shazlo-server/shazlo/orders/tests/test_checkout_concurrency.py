"""order_place under real parallel load: separate threads, separate connections, one database."""

import uuid
from collections.abc import Callable
from typing import Any

import pytest

from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.checkout import order_place
from shazlo.orders.models import CartItem, Inventory, Order, OutboxEvent, StockReservation
from shazlo.orders.services import cart_add
from shazlo.orders.tests.factories import InventoryFactory
from shazlo.orders.tests.parallel import in_parallel
from shazlo.users.models import ServiceablePincode, User
from shazlo.users.tests.factories import AddressFactory, UserFactory

# Threads must see committed rows.
pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    ServiceablePincode.objects.create(pincode="380009", area="Ashram Road")


def shop(stock: int) -> uuid.UUID:
    v = variant(79900)
    product = VendorCatalogItemFactory.create(variants=[v])
    variant_id = uuid.UUID(v["id"])
    InventoryFactory.create(
        variant_id=variant_id, product=product, vendor_id=product.vendor_id, on_hand=stock
    )
    return variant_id


def customer_with(variant_id: uuid.UUID, quantity: int = 1) -> tuple[User, Any]:
    user = UserFactory.create(is_guest=False)
    address = AddressFactory.create(user=user)
    cart_add(user, variant_id, quantity)
    return user, address


def placer(user: User, address: Any, key: str) -> Callable[[], list[Order]]:
    return lambda: order_place(
        user, address_id=address.pk, payment_method="cod", idempotency_key=key
    )


def is_stock_unavailable(result: Any) -> bool:
    return isinstance(result, ApplicationError) and result.extra["code"] == "stock_unavailable"


def test_the_same_checkout_sent_six_times_at_once_makes_one_order() -> None:
    variant_id = shop(stock=10)
    user, address = customer_with(variant_id, quantity=2)

    results = in_parallel([placer(user, address, "double-tap") for _ in range(6)])

    assert all(isinstance(r, list) for r in results), results
    assert {tuple(o.pk for o in r) for r in results} == {(Order.objects.get().pk,)}
    assert Order.objects.count() == 1
    assert Inventory.objects.get(pk=variant_id).reserved == 2  # reserved once, not six times
    assert OutboxEvent.objects.count() == 1


def test_two_shoppers_race_for_the_last_unit_and_exactly_one_gets_it() -> None:
    variant_id = shop(stock=1)
    first = customer_with(variant_id)
    second = customer_with(variant_id)

    results = in_parallel([placer(*first, "k1"), placer(*second, "k2")])

    winners = [r for r in results if isinstance(r, list)]
    assert len(winners) == 1, results
    assert sum(is_stock_unavailable(r) for r in results) == 1, results
    assert Order.objects.count() == 1
    assert Inventory.objects.get(pk=variant_id).reserved == 1
    # The one who lost still has the item in the cart and no order.
    loser_user = first[0] if is_stock_unavailable(results[0]) else second[0]
    assert CartItem.objects.filter(cart__user=loser_user).count() == 1
    assert not Order.objects.filter(customer=loser_user).exists()


def test_ten_shoppers_for_three_units_sell_exactly_three() -> None:
    variant_id = shop(stock=3)
    shoppers = [customer_with(variant_id) for _ in range(10)]

    results = in_parallel([placer(u, a, f"k{i}") for i, (u, a) in enumerate(shoppers)])

    assert sum(isinstance(r, list) for r in results) == 3, results
    assert sum(is_stock_unavailable(r) for r in results) == 7, results
    assert Order.objects.count() == 3
    assert Inventory.objects.get(pk=variant_id).reserved == 3
    assert StockReservation.objects.count() == 3


def test_a_person_who_submits_twice_with_different_keys_orders_once() -> None:
    variant_id = shop(stock=10)
    user, address = customer_with(variant_id)

    results = in_parallel([placer(user, address, "key-a"), placer(user, address, "key-b")])

    assert sum(isinstance(r, list) for r in results) == 1, results
    losers = [r for r in results if not isinstance(r, list)]
    assert len(losers) == 1
    assert isinstance(losers[0], ApplicationError) and losers[0].extra["code"] == "cart_empty"
    assert Order.objects.count() == 1
    assert Inventory.objects.get(pk=variant_id).reserved == 1
