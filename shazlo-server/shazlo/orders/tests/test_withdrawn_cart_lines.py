"""A cart line whose product was withdrawn, or whose size was removed.

The cart does not show such a line, so the person cannot take it out, and checkout used to refuse
the cart for good. Checkout still says so once (`cart_changed`, naming the variants) and then the
line is gone, so the next checkout goes through with what the bag shows.
"""

import uuid
from collections.abc import Callable
from typing import Any

import pytest

from shazlo.catalog.models import CatalogItem, VendorState
from shazlo.catalog.tests.factories import variant
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.attempts import checkout_confirm, checkout_start
from shazlo.orders.checkout import order_place
from shazlo.orders.models import CartItem, CheckoutAttempt, Inventory, Order
from shazlo.orders.selectors import cart_get
from shazlo.orders.services import cart_add, cart_drop_withdrawn
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.users.models import Address, User
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


@pytest.fixture
def buyer() -> User:
    return customer()


@pytest.fixture
def address(buyer: User) -> Address:
    return AddressFactory.create(user=buyer)


def withdraw(product: CatalogItem) -> None:
    CatalogItem.objects.filter(pk=product.pk).update(status=CatalogItem.Status.HIDDEN)


def remove_the_size(product: CatalogItem) -> None:
    CatalogItem.objects.filter(pk=product.pk).update(variants=[variant()])


def place(user: User, address: Address) -> list[Order]:
    return order_place(
        user, address_id=address.pk, payment_method="cod", idempotency_key=uuid.uuid4().hex
    )


def start(user: User, address: Address) -> CheckoutAttempt:
    return checkout_start(
        user, address_id=address.pk, payment_method="cod", idempotency_key=uuid.uuid4().hex
    )


def variants_in(user: User) -> set[uuid.UUID]:
    return set(CartItem.objects.filter(cart__user=user).values_list("variant_id", flat=True))


@pytest.mark.parametrize("gone", [withdraw, remove_the_size])
@pytest.mark.parametrize("checkout", [place, start])
def test_checkout_reports_the_line_once_then_goes_through_without_it(
    buyer: User,
    address: Address,
    checkout: Callable[[User, Address], Any],
    gone: Callable[[CatalogItem], None],
) -> None:
    _, kept = shop(price=50000)
    product, lost = shop(price=70000)
    cart_add(buyer, kept, 1)
    cart_add(buyer, lost, 1)
    gone(product)
    bag = cart_get(buyer)
    assert [line.variant.id for line in bag.lines] == [kept]  # what the person sees

    with pytest.raises(ApplicationError) as error:
        checkout(buyer, address)
    assert error.value.extra == {"code": "cart_changed", "variantIds": [str(lost)]}
    assert not Order.objects.exists()
    assert not CheckoutAttempt.objects.exists()
    assert variants_in(buyer) == {kept}

    checkout(buyer, address)  # and now it works
    (order,) = place(buyer, address) if checkout is start else Order.objects.all()
    assert order.total_paise == bag.subtotal_paise  # exactly what the bag showed


def test_a_cart_of_nothing_but_withdrawn_lines_becomes_empty(buyer: User, address: Address) -> None:
    product, lost = shop()
    cart_add(buyer, lost, 1)
    withdraw(product)
    codes = []
    for _ in range(2):
        with pytest.raises(ApplicationError) as error:
            place(buyer, address)
        codes.append(error.value.extra["code"])
    assert codes == ["cart_changed", "cart_empty"]  # told first, never just "your cart is empty"


def test_confirm_closes_the_attempt_and_drops_the_line(buyer: User, address: Address) -> None:
    _, kept = shop()
    product, lost = shop()
    cart_add(buyer, kept, 1)
    cart_add(buyer, lost, 1)
    attempt = start(buyer, address)
    withdraw(product)

    with pytest.raises(ApplicationError) as error:
        checkout_confirm(buyer, attempt.pk)
    assert error.value.extra["reason"] == "cart_changed"
    assert error.value.extra["reasonExtra"] == {"variantIds": [str(lost)]}
    attempt.refresh_from_db()
    assert (attempt.status, attempt.reason) == ("rejected", "cart_changed")
    assert variants_in(buyer) == {kept}

    _, orders = checkout_confirm(buyer, start(buyer, address).pk)
    assert [item.variant_id for item in orders[0].items.all()] == [kept]


def test_a_bag_that_only_changed_keeps_every_line(buyer: User, address: Address) -> None:
    """cart_changed is also the answer when the person edited the bag: nothing was withdrawn."""
    _, first = shop()
    _, second = shop()
    cart_add(buyer, first, 1)
    attempt = start(buyer, address)
    cart_add(buyer, second, 1)
    with pytest.raises(ApplicationError):
        checkout_confirm(buyer, attempt.pk)
    assert variants_in(buyer) == {first, second}


def test_a_blocked_vendors_line_stays_since_the_bag_shows_it(buyer: User, address: Address) -> None:
    product, blocked = shop()
    cart_add(buyer, blocked, 1)
    assert product.vendor_id is not None
    VendorState.objects.create(vendor_id=product.vendor_id, status="suspended", status_version=1)
    for _ in range(2):
        with pytest.raises(ApplicationError) as error:
            place(buyer, address)
        assert error.value.extra["code"] == "vendor_not_approved"
    assert variants_in(buyer) == {blocked}
    assert [line.variant.id for line in cart_get(buyer).lines] == [blocked]


def test_only_what_was_reported_and_is_still_withdrawn_is_dropped(buyer: User) -> None:
    """The product may be back, or another one gone, by the time the line is dropped."""
    back_product, back = shop()
    gone_product, gone = shop()
    unreported_product, unreported = shop()
    for variant_id in (back, gone, unreported):
        cart_add(buyer, variant_id, 1)
    withdraw(gone_product)
    withdraw(unreported_product)
    assert back_product.status == CatalogItem.Status.APPROVED

    assert cart_drop_withdrawn(buyer, [back, gone]) == 1

    assert variants_in(buyer) == {back, unreported}


def test_another_persons_cart_is_not_touched(buyer: User, address: Address) -> None:
    other = customer()
    product, lost = shop()
    cart_add(buyer, lost, 1)
    cart_add(other, lost, 1)
    withdraw(product)
    with pytest.raises(ApplicationError):
        place(buyer, address)
    assert variants_in(buyer) == set()
    assert variants_in(other) == {lost}  # they have not been told yet


def test_no_stock_is_held_by_a_refused_checkout(buyer: User, address: Address) -> None:
    _, kept = shop(stock=3)
    product, lost = shop(stock=3)
    cart_add(buyer, kept, 2)
    cart_add(buyer, lost, 2)
    withdraw(product)
    with pytest.raises(ApplicationError):
        place(buyer, address)
    assert set(Inventory.objects.values_list("reserved", flat=True)) == {0}
