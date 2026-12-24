"""order_place: the cart becomes orders, or nothing happens at all."""

import re
import uuid
from datetime import UTC, datetime
from typing import Any

import pytest

from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.checkout import order_place
from shazlo.orders.models import (
    CartItem,
    Inventory,
    Order,
    OrderItem,
    OrderStatusEvent,
    OutboxEvent,
    StockReservation,
)
from shazlo.orders.services import cart_add
from shazlo.orders.tests.factories import InventoryFactory
from shazlo.users.models import ServiceablePincode, User
from shazlo.users.tests.factories import AddressFactory, UserFactory

pytestmark = pytest.mark.django_db

IMAGE = [{"url": "https://images.example.test/kurta.jpg", "position": 0}]


@pytest.fixture(autouse=True)
def serviceable() -> None:
    ServiceablePincode.objects.create(pincode="380009", area="Ashram Road")


@pytest.fixture
def buyer() -> User:
    return UserFactory.create(is_guest=False)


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


def place(user: User, key: str = "key-1", method: str = "cod", **kwargs: Any) -> list[Order]:
    address = kwargs.pop("address", None) or AddressFactory.create(user=user)
    return order_place(
        user, address_id=address.pk, payment_method=method, idempotency_key=key, **kwargs
    )


def code_of(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


def assert_nothing_happened(user: User) -> None:
    assert not Order.objects.exists()
    assert not OrderItem.objects.exists()
    assert not StockReservation.objects.exists()
    assert not OutboxEvent.objects.exists()
    assert not OrderStatusEvent.objects.exists()


# --- the golden order -------------------------------------------------------------------------


def test_golden_order_two_kurtas_cash_on_delivery(buyer: User) -> None:
    product, variant_id = shop(price=79900, stock=10)
    cart_add(buyer, variant_id, 2)
    when = datetime(2026, 11, 10, 9, 30, tzinfo=UTC)

    (order,) = place(buyer, now=when, note="Ring the bell")

    assert re.fullmatch(r"SHZ-2026-\d{6,}", order.number)
    assert (order.status, order.payment_method, order.payment_status) == (
        "placed",
        "cod",
        "pending",
    )
    assert order.customer == buyer
    assert order.vendor_id == product.vendor_id
    assert order.placed_at == when
    assert order.note == "Ring the bell"
    # 2 x Rs 799 = Rs 1598.00; 15% commission = Rs 239.70; no delivery fee by default.
    assert (order.subtotal_paise, order.delivery_fee_paise, order.total_paise) == (
        159800,
        0,
        159800,
    )
    assert (order.commission_bps, order.commission_paise, order.vendor_net_paise) == (
        1500,
        23970,
        135830,
    )
    assert order.price_versions == {str(product.pk): product.version}
    assert order.version == 1


def test_the_items_keep_the_title_size_price_and_return_policy_as_they_were(buyer: User) -> None:
    product, variant_id = shop(
        price=49900, title="Block print kurta", returnable=True, return_window_days=7
    )
    cart_add(buyer, variant_id, 3)

    (order,) = place(buyer)

    (item,) = order.items.all()
    assert (item.title, item.size, item.color) == ("Block print kurta", "M", "Red")
    assert (item.unit_price_paise, item.quantity, item.line_total_paise) == (49900, 3, 149700)
    assert item.image_url == "https://images.example.test/kurta.jpg"
    assert (item.returnable, item.return_window_days) == (True, 7)
    assert item.variant_id == variant_id
    assert item.product_id == product.pk


def test_the_delivery_address_is_copied_into_the_order(buyer: User) -> None:
    _, variant_id = shop()
    cart_add(buyer, variant_id, 1)
    address = AddressFactory.create(user=buyer, recipient_name="Meera Joshi", line1="4 Law Garden")

    (order,) = place(buyer, address=address)
    address.line1 = "somewhere else now"
    address.save()
    order.refresh_from_db()

    assert order.customer_name == "Meera Joshi"
    assert order.customer_phone == address.phone
    assert order.address_snapshot["line1"] == "4 Law Garden"
    assert order.address_snapshot["pincode"] == "380009"


def test_placing_reserves_the_stock_empties_the_cart_and_writes_the_history(buyer: User) -> None:
    _, variant_id = shop(stock=10)
    cart_add(buyer, variant_id, 4)

    (order,) = place(buyer)

    stock = Inventory.objects.get(pk=variant_id)
    assert (stock.on_hand, stock.reserved) == (10, 4)
    (held,) = StockReservation.objects.all()
    assert (held.order_id, held.variant_id, held.quantity, held.status) == (
        order.pk,
        variant_id,
        4,
        "held",
    )
    assert held.expires_at is None  # cash on delivery does not expire
    assert not CartItem.objects.filter(cart__user=buyer).exists()
    (event,) = OrderStatusEvent.objects.all()
    assert (event.from_status, event.to_status, event.actor_type, event.actor_id) == (
        "",
        "placed",
        "customer",
        buyer.pk,
    )


def test_the_outbox_gets_an_order_placed_fact_with_everything_the_vendor_needs(
    buyer: User,
) -> None:
    _, variant_id = shop(price=79900)
    cart_add(buyer, variant_id, 2)
    (order,) = place(buyer)

    (fact,) = OutboxEvent.objects.all()
    assert (fact.type, fact.aggregate_id, fact.version, fact.published_at) == (
        "order.placed",
        order.pk,
        1,
        None,
    )
    payload = fact.payload
    assert payload["number"] == order.number
    assert payload["total_paise"] == 159800
    assert payload["address"]["pincode"] == "380009"
    assert payload["customer_phone"] == order.customer_phone
    assert [(i["variant_id"], i["quantity"]) for i in payload["items"]] == [(str(variant_id), 2)]


# --- several vendors ----------------------------------------------------------------------------


def test_a_cart_with_two_vendors_becomes_two_orders_priced_separately(
    buyer: User, settings: Any
) -> None:
    settings.ORDER_DELIVERY_FEE_PAISE = 4900
    _, first = shop(price=79900, commission_bps=1500)
    _, second = shop(price=49900, commission_bps=1000)
    cart_add(buyer, first, 1)
    cart_add(buyer, second, 2)

    orders = place(buyer)

    assert len(orders) == 2
    assert len({o.checkout_group_id for o in orders}) == 1
    assert len({o.vendor_id for o in orders}) == 2
    assert len({o.number for o in orders}) == 2
    by_subtotal = {o.subtotal_paise: o for o in orders}
    one, two = by_subtotal[79900], by_subtotal[99800]
    # Each order pays its own delivery fee (two deliveries) and its own vendor's commission.
    assert (one.total_paise, one.commission_paise) == (79900 + 4900, 11985)
    assert (two.total_paise, two.commission_paise) == (99800 + 4900, 9980)
    assert OutboxEvent.objects.count() == 2
    assert StockReservation.objects.count() == 2


def test_two_products_of_one_vendor_share_an_order(buyer: User) -> None:
    vendor = uuid.uuid4()
    _, a = shop(price=10000, vendor_id=vendor)
    _, b = shop(price=20000, vendor_id=vendor)
    cart_add(buyer, a, 1)
    cart_add(buyer, b, 1)

    (order,) = place(buyer)

    assert order.items.count() == 2
    assert order.subtotal_paise == 30000


# --- repeating a request ------------------------------------------------------------------------


def test_the_same_key_again_returns_the_same_orders_and_changes_nothing(buyer: User) -> None:
    _, variant_id = shop(stock=10)
    cart_add(buyer, variant_id, 2)
    first = place(buyer, key="same")
    cart_add(buyer, variant_id, 1)  # the cart is not empty again, but the key is a repeat

    again = place(buyer, key="same")

    assert [o.pk for o in again] == [o.pk for o in first]
    assert Order.objects.count() == 1
    assert Inventory.objects.get(pk=variant_id).reserved == 2
    assert OutboxEvent.objects.count() == 1
    assert CartItem.objects.filter(cart__user=buyer).count() == 1  # the new line was not touched


def test_another_key_places_a_new_order(buyer: User) -> None:
    _, variant_id = shop(stock=10)
    cart_add(buyer, variant_id, 1)
    place(buyer, key="one")
    cart_add(buyer, variant_id, 1)
    place(buyer, key="two")
    assert Order.objects.count() == 2
    assert Inventory.objects.get(pk=variant_id).reserved == 2


def test_two_people_may_use_the_same_key_text(buyer: User) -> None:
    other = UserFactory.create(is_guest=False)
    _, variant_id = shop(stock=10)
    cart_add(buyer, variant_id, 1)
    cart_add(other, variant_id, 1)
    place(buyer, key="shared")
    place(other, key="shared")
    assert Order.objects.count() == 2


# --- refusals: nothing may be left behind ------------------------------------------------------


def test_an_empty_cart_is_refused(buyer: User) -> None:
    with pytest.raises(ApplicationError) as caught:
        place(buyer)
    assert code_of(caught) == "cart_empty"
    assert_nothing_happened(buyer)


def test_someone_elses_address_or_an_unknown_one_is_not_found(buyer: User) -> None:
    _, variant_id = shop()
    cart_add(buyer, variant_id, 1)
    strangers = AddressFactory.create(user=UserFactory.create())
    for address_id in (strangers.pk, uuid.uuid4()):
        with pytest.raises(ApplicationError) as caught:
            order_place(buyer, address_id=address_id, payment_method="cod", idempotency_key="k")
        assert code_of(caught) == "not_found"
    assert_nothing_happened(buyer)
    assert CartItem.objects.filter(cart__user=buyer).count() == 1


def test_an_address_outside_the_delivery_area_is_refused(buyer: User) -> None:
    _, variant_id = shop()
    cart_add(buyer, variant_id, 1)
    far = AddressFactory.create(user=buyer, pincode="110001")
    with pytest.raises(ApplicationError) as caught:
        place(buyer, address=far)
    assert code_of(caught) == "not_serviceable"
    assert_nothing_happened(buyer)


def test_a_closed_pincode_is_refused(buyer: User) -> None:
    ServiceablePincode.objects.filter(pincode="380009").update(is_active=False)
    _, variant_id = shop()
    cart_add(buyer, variant_id, 1)
    with pytest.raises(ApplicationError) as caught:
        place(buyer)
    assert code_of(caught) == "not_serviceable"


def test_one_short_line_refuses_the_whole_cart_and_lists_every_short_line(buyer: User) -> None:
    _, plenty = shop(stock=10)
    _, scarce = shop(stock=1)
    _, gone = shop(stock=0)
    for variant_id, quantity in ((plenty, 2), (scarce, 3), (gone, 1)):
        cart_add(buyer, variant_id, quantity)

    with pytest.raises(ApplicationError) as caught:
        place(buyer)

    assert code_of(caught) == "stock_unavailable"
    lines = {line["variantId"]: line for line in caught.value.extra["lines"]}
    assert set(lines) == {str(scarce), str(gone)}
    assert lines[str(scarce)]["available"] == 1
    assert_nothing_happened(buyer)
    assert Inventory.objects.get(pk=plenty).reserved == 0  # the plentiful line was not held
    assert CartItem.objects.filter(cart__user=buyer).count() == 3  # the cart is intact


def test_a_product_withdrawn_after_it_was_added_is_reported_and_nothing_ordered(
    buyer: User,
) -> None:
    _, kept = shop()
    hidden_product, hidden = shop()
    cart_add(buyer, kept, 1)
    cart_add(buyer, hidden, 1)
    CatalogItem.objects.filter(pk=hidden_product.pk).update(
        status=CatalogItem.Status.HIDDEN, feed_eligible=False
    )

    with pytest.raises(ApplicationError) as caught:
        place(buyer)

    assert code_of(caught) == "cart_changed"
    assert caught.value.extra["variantIds"] == [str(hidden)]
    assert_nothing_happened(buyer)
    # Told once, and then the line the bag cannot show is gone (test_withdrawn_cart_lines.py).
    assert [i.variant_id for i in CartItem.objects.filter(cart__user=buyer)] == [kept]


def test_a_variant_removed_from_the_product_is_reported(buyer: User) -> None:
    product, variant_id = shop()
    cart_add(buyer, variant_id, 1)
    CatalogItem.objects.filter(pk=product.pk).update(variants=[variant()])
    with pytest.raises(ApplicationError) as caught:
        place(buyer)
    assert code_of(caught) == "cart_changed"
    assert_nothing_happened(buyer)


def test_the_price_is_the_one_in_the_catalog_when_the_order_is_placed(buyer: User) -> None:
    product, variant_id = shop(price=79900)
    cart_add(buyer, variant_id, 1)
    changed = [{**product.variants[0], "price_paise": 59900, "mrp_paise": 79900}]
    CatalogItem.objects.filter(pk=product.pk).update(variants=changed, version=2)

    (order,) = place(buyer)

    assert order.subtotal_paise == 59900
    assert order.price_versions == {str(product.pk): 2}


def test_lines_of_one_vendor_with_different_commission_rates_ask_to_try_again(
    buyer: User,
) -> None:
    vendor = uuid.uuid4()
    _, a = shop(vendor_id=vendor, commission_bps=1500)
    _, b = shop(vendor_id=vendor, commission_bps=1000)
    cart_add(buyer, a, 1)
    cart_add(buyer, b, 1)
    with pytest.raises(ApplicationError) as caught:
        place(buyer)
    assert code_of(caught) == "catalog_updating"
    assert_nothing_happened(buyer)


def test_online_payment_is_refused_while_it_is_switched_off(buyer: User) -> None:
    _, variant_id = shop()
    cart_add(buyer, variant_id, 1)
    with pytest.raises(ApplicationError) as caught:
        place(buyer, method="online")
    assert code_of(caught) == "online_payments_disabled"
    assert_nothing_happened(buyer)


@pytest.mark.parametrize("method", ["", "cash", "COD", "card"])
def test_an_unknown_payment_method_is_refused(buyer: User, method: str) -> None:
    with pytest.raises(ApplicationError) as caught:
        place(buyer, method=method)
    assert code_of(caught) == "validation_error"


@pytest.mark.parametrize("key", ["", "   ", "x" * 65])
def test_the_key_must_be_present_and_not_too_long(buyer: User, key: str) -> None:
    with pytest.raises(ApplicationError) as caught:
        place(buyer, key=key)
    assert code_of(caught) == "validation_error"


def test_a_note_cannot_be_enormous(buyer: User) -> None:
    with pytest.raises(ApplicationError) as caught:
        place(buyer, note="x" * 301)
    assert code_of(caught) == "validation_error"


def test_a_failure_halfway_leaves_no_order_no_held_stock_and_a_full_cart(
    buyer: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, variant_id = shop(stock=10)
    cart_add(buyer, variant_id, 2)

    def boom(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("the last step fails")

    monkeypatch.setattr("shazlo.orders.checkout.outbox_add", boom)
    with pytest.raises(RuntimeError):
        place(buyer)

    assert_nothing_happened(buyer)
    assert Inventory.objects.get(pk=variant_id).reserved == 0
    assert CartItem.objects.get(cart__user=buyer).quantity == 2


def test_order_numbers_keep_going_up(buyer: User) -> None:
    _, variant_id = shop(stock=10)
    numbers = []
    for key in ("a", "b", "c"):
        cart_add(buyer, variant_id, 1)
        numbers.append(place(buyer, key=key)[0].number)
    assert numbers == sorted(numbers)
    assert len(set(numbers)) == 3
