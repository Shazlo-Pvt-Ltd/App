"""Helpers shared by the order tests: a stocked product, and an order placed the real way."""

import uuid
from typing import Any

from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.orders.checkout import order_place
from shazlo.orders.models import Order
from shazlo.orders.services import cart_add
from shazlo.orders.tests.factories import InventoryFactory
from shazlo.orders.transitions import order_confirm, order_deliver, order_ship
from shazlo.users.models import ServiceablePincode, User
from shazlo.users.tests.factories import AddressFactory, UserFactory

IMAGE = [{"url": "https://images.example.test/kurta.jpg", "position": 0}]


def make_serviceable() -> None:
    ServiceablePincode.objects.get_or_create(pincode="380009", defaults={"area": "Ashram Road"})


def shop(
    price: int = 79900,
    stock: int = 10,
    vendor_id: uuid.UUID | None = None,
    commission_bps: int = 1500,
    **fields: Any,
) -> tuple[CatalogItem, uuid.UUID]:
    """A vendor product with one variant and some stock; returns it and the variant id."""
    v = variant(price)
    product = VendorCatalogItemFactory.create(
        variants=[v],
        images=IMAGE,
        commission_bps=commission_bps,
        vendor_id=vendor_id or uuid.uuid4(),
        **fields,
    )
    variant_id = uuid.UUID(v["id"])
    InventoryFactory.create(
        variant_id=variant_id, product=product, vendor_id=product.vendor_id, on_hand=stock
    )
    return product, variant_id


def customer() -> User:
    return UserFactory.create(is_guest=False)


def place_order(
    user: User | None = None,
    *,
    quantity: int = 2,
    stock: int = 10,
    method: str = "cod",
    key: str | None = None,
    variant_id: uuid.UUID | None = None,
    **product_fields: Any,
) -> tuple[Order, uuid.UUID]:
    """Place one real order (through order_place) and return it with its variant id. Pass
    `variant_id` to buy a variant that already exists (several orders for the same stock)."""
    user = user or customer()
    if variant_id is None:
        _, variant_id = shop(stock=stock, **product_fields)
    cart_add(user, variant_id, quantity)
    address = AddressFactory.create(user=user)
    (order,) = order_place(
        user,
        address_id=address.pk,
        payment_method=method,
        idempotency_key=key or uuid.uuid4().hex,
    )
    return order, variant_id


def delivered_order(user: User | None = None, **kwargs: Any) -> tuple[Order, uuid.UUID]:
    """An order that has been confirmed, shipped and delivered."""
    order, variant_id = place_order(user, **kwargs)
    order_confirm(order.pk)
    order_ship(order.pk)
    order_deliver(order.pk)
    return Order.objects.get(pk=order.pk), variant_id
