"""A vendor that is not approved cannot sell: nothing new goes into a cart, no cart checks out,
no waiting order is confirmed. Orders already confirmed carry on, and cancelling always works."""

import uuid

import pytest

from shazlo.catalog.models import CatalogItem, VendorState
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.checkout import order_place
from shazlo.orders.models import CartItem, Inventory, Order
from shazlo.orders.services import cart_add, cart_add_products
from shazlo.orders.states import Actor, OrderStatus
from shazlo.orders.tests.support import customer, make_serviceable, place_order, shop
from shazlo.orders.transitions import order_cancel_by, order_confirm, order_ship
from shazlo.users.models import User
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def vendor_of(product: CatalogItem) -> uuid.UUID:
    assert product.vendor_id is not None
    return product.vendor_id


def block(vendor_id: uuid.UUID, status: str = "suspended") -> None:
    VendorState.objects.create(vendor_id=vendor_id, status=status, status_version=1)


def code_of(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


# --- the cart -------------------------------------------------------------------------------


def test_nothing_from_a_blocked_vendor_goes_into_a_cart() -> None:
    product, variant_id = shop()
    block(vendor_of(product))
    user = customer()
    with pytest.raises(ApplicationError) as error:
        cart_add(user, variant_id, 1)
    assert code_of(error) == "vendor_not_approved"
    assert not CartItem.objects.exists()


def test_another_vendors_product_is_unaffected() -> None:
    blocked, _ = shop()
    _, other_variant = shop()
    block(vendor_of(blocked))
    cart_add(customer(), other_variant, 1)
    assert CartItem.objects.count() == 1


def test_once_approved_again_the_vendor_can_sell() -> None:
    product, variant_id = shop()
    block(vendor_of(product))
    VendorState.objects.filter(pk=vendor_of(product)).update(status="approved")
    cart_add(customer(), variant_id, 1)
    assert CartItem.objects.count() == 1


def test_adding_a_closet_to_the_cart_names_the_blocked_products_and_adds_nothing() -> None:
    blocked, _ = shop()
    fine, _ = shop()
    block(vendor_of(blocked))
    with pytest.raises(ApplicationError) as error:
        cart_add_products(customer(), [fine, blocked])
    assert code_of(error) == "cannot_add_to_cart"
    assert error.value.extra["vendorNotApproved"] == [str(blocked.pk)]
    assert not CartItem.objects.exists()  # all or nothing, as before


# --- checkout -------------------------------------------------------------------------------


def checkout(user: User) -> list[Order]:
    address = AddressFactory.create(user=user)
    return order_place(
        user, address_id=address.pk, payment_method="cod", idempotency_key=uuid.uuid4().hex
    )


def test_a_cart_with_a_line_from_a_blocked_vendor_does_not_check_out() -> None:
    product, variant_id = shop()
    user = customer()
    cart_add(user, variant_id, 2)  # fine when it was added...
    block(vendor_of(product))  # ...the vendor is suspended afterwards
    with pytest.raises(ApplicationError) as error:
        checkout(user)
    assert code_of(error) == "vendor_not_approved"
    assert error.value.extra["variantIds"] == [str(variant_id)]
    assert not Order.objects.exists()
    assert Inventory.objects.get(pk=variant_id).reserved == 0  # no stock was held
    assert CartItem.objects.count() == 1  # the cart is untouched


def test_one_blocked_line_stops_the_whole_checkout_all_or_nothing() -> None:
    blocked, blocked_variant = shop()
    _, fine_variant = shop()
    user = customer()
    cart_add(user, blocked_variant, 1)
    cart_add(user, fine_variant, 1)
    block(vendor_of(blocked))
    with pytest.raises(ApplicationError) as error:
        checkout(user)
    assert code_of(error) == "vendor_not_approved"
    assert error.value.extra["variantIds"] == [str(blocked_variant)]
    assert not Order.objects.exists()
    assert Inventory.objects.get(pk=fine_variant).reserved == 0


# --- orders already placed ------------------------------------------------------------------


def test_a_waiting_order_is_not_confirmed_for_a_blocked_vendor() -> None:
    order, _ = place_order()
    block(order.vendor_id)
    version = order.version
    with pytest.raises(ApplicationError) as error:
        order_confirm(order.pk)
    assert code_of(error) == "vendor_not_approved"
    order.refresh_from_db()
    assert (order.status, order.version) == (OrderStatus.PLACED.value, version)


def test_the_order_can_be_confirmed_once_the_vendor_is_approved_again() -> None:
    order, _ = place_order()
    block(order.vendor_id)
    VendorState.objects.filter(pk=order.vendor_id).update(status="approved")
    assert order_confirm(order.pk).status == OrderStatus.CONFIRMED.value


def test_another_vendors_order_still_looks_missing_before_the_block_is_considered() -> None:
    order, _ = place_order()
    block(order.vendor_id)
    with pytest.raises(ApplicationError) as error:
        order_confirm(order.pk, vendor_id=uuid.uuid4())
    assert code_of(error) == "not_found"


def test_an_order_confirmed_before_the_block_can_still_ship() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    block(order.vendor_id)
    assert order_ship(order.pk).status == OrderStatus.SHIPPED.value


def test_cancelling_always_works_for_a_blocked_vendor() -> None:
    order, variant_id = place_order(quantity=2)
    block(order.vendor_id)
    cancelled = order_cancel_by(order.pk, actor=Actor.VENDOR, reason="vendor suspended")
    assert cancelled.status == OrderStatus.CANCELLED.value
    assert Inventory.objects.get(pk=variant_id).reserved == 0  # stock went back


# --- a new rate applies to new orders only ---------------------------------------------------


def test_a_commission_change_reaches_new_orders_and_leaves_old_ones_alone() -> None:
    from shazlo.catalog.events import event_receive

    old_order, variant_id = place_order(commission_bps=1500)
    vendor_id = old_order.vendor_id
    event_receive(
        {
            "event_id": str(uuid.uuid4()),
            "type": "vendor.commission_changed",
            "producer": "vendor",
            "payload": {
                "vendor_id": str(vendor_id),
                "commission_bps": 1000,
                "effective_from": "2026-11-12T09:30:00+05:30",
                "version": 1,
            },
        }
    )
    new_order, _ = place_order(variant_id=variant_id)
    old_order.refresh_from_db()
    assert old_order.commission_bps == 1500
    assert new_order.commission_bps == 1000
