"""Regression tests for the checkout and stock defects found by the PR 67 audit.

Each test failed on the code before its fix, for the reason in its docstring.
"""

import uuid
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.checkout import order_place
from shazlo.orders.models import Order
from shazlo.orders.services import cart_add
from shazlo.orders.tests.factories import InventoryFactory
from shazlo.orders.tests.fake_razorpay import FakeRazorpay
from shazlo.orders.tests.support import IMAGE, customer, make_serviceable, shop
from shazlo.users.models import User
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def _place_cart(user: User, key: str = "k", **kwargs: Any) -> list[Order]:
    address = AddressFactory.create(user=user)
    return order_place(
        user, address_id=address.pk, payment_method="cod", idempotency_key=key, **kwargs
    )


def test_a_variant_with_a_long_colour_name_can_be_ordered() -> None:
    """OrderItem.size and .color hold 40 characters and the catalog does not bound them: a
    48-character colour made every checkout of that product fail with a database error (500)."""
    user = customer()
    colour = "Midnight Blue with Golden Zari Embroidery Border"
    v = variant(79900, color=colour)
    product = VendorCatalogItemFactory.create(variants=[v], images=IMAGE)
    variant_id = uuid.UUID(v["id"])
    InventoryFactory.create(
        variant_id=variant_id, product=product, vendor_id=product.vendor_id, on_hand=5
    )
    cart_add(user, variant_id, 1)
    (order,) = _place_cart(user)
    assert order.items.get().color == colour[:40]


def test_an_order_too_large_for_the_money_columns_is_refused_cleanly() -> None:
    """Money columns are 32-bit: 20 units at Rs 11 lakh is 2.2e9 paise, and checkout failed with
    "integer out of range" (500) instead of a coded refusal."""
    user = customer()
    _, variant_id = shop(price=110_000_000, stock=50)
    cart_add(user, variant_id, 20)
    with pytest.raises(ApplicationError) as error:
        _place_cart(user, "big")
    assert error.value.extra["code"] == "order_too_large"
    assert not Order.objects.exists()


@pytest.mark.parametrize("field", ["note", "key"])
def test_a_nul_character_is_refused_cleanly(field: str) -> None:
    """Postgres text cannot hold NUL: a note or key with one failed with a DataError (500)."""
    user = customer()
    _, variant_id = shop()
    cart_add(user, variant_id, 1)
    kwargs = {"note": "leave at gate\x00"} if field == "note" else {}
    with pytest.raises(ApplicationError) as error:
        _place_cart(user, "nul\x00" if field == "key" else "ok", **kwargs)
    assert error.value.extra["code"] == "validation_error"


def test_a_replay_of_an_online_checkout_returns_its_orders_after_the_switch_goes_off(
    razorpay: FakeRazorpay, settings: Any
) -> None:
    """The payment method's availability was checked before the key lookup, so after online
    payment was switched off a retry of an earlier online checkout got online_payments_disabled
    instead of its orders."""
    user = customer()
    _, variant_id = shop()
    cart_add(user, variant_id, 1)
    address = AddressFactory.create(user=user)
    (first,) = order_place(
        user, address_id=address.pk, payment_method="online", idempotency_key="o"
    )
    settings.ONLINE_PAYMENTS_ENABLED = False
    (again,) = order_place(
        user, address_id=address.pk, payment_method="online", idempotency_key="o"
    )
    assert again.pk == first.pk
    with pytest.raises(ApplicationError) as error:  # a new checkout is still refused
        cart_add(user, variant_id, 1)
        order_place(user, address_id=address.pk, payment_method="online", idempotency_key="n")
    assert error.value.extra["code"] == "online_payments_disabled"


def _checkout_queries(lines: int) -> int:
    user, vendor = customer(), uuid.uuid4()
    for _ in range(lines):
        _, variant_id = shop(vendor_id=vendor)
        cart_add(user, variant_id, 1)
    address = AddressFactory.create(user=user)
    with CaptureQueriesContext(connection) as ctx:
        order_place(user, address_id=address.pk, payment_method="cod", idempotency_key="n")
    return len(ctx.captured_queries)


def test_checkout_writes_the_reservations_in_one_statement() -> None:
    """Every line cost an UPDATE of its stock row and an INSERT of its reservation, inside the
    transaction that holds the person, the cart and the stock locked. The reservations are now
    one INSERT, leaving one statement per extra line (its stock row)."""
    one, ten = _checkout_queries(1), _checkout_queries(10)
    assert ten - one <= 9, f"1 line: {one} queries, 10 lines: {ten}"


def test_no_two_indexes_on_the_order_tables_cover_the_same_columns() -> None:
    """Six explicit indexes repeated the index Django already makes for a foreign key: twice
    the write cost and the space for nothing."""
    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT t.relname, array_agg(i.relname ORDER BY i.relname)
            FROM pg_index ix
            JOIN pg_class i ON i.oid = ix.indexrelid
            JOIN pg_class t ON t.oid = ix.indrelid
            WHERE t.relname LIKE 'orders_%%'
            GROUP BY t.relname, ix.indkey::text, ix.indclass::text,
                     coalesce(pg_get_expr(ix.indpred, ix.indrelid), '')
            HAVING count(*) > 1
            """
        )
        duplicates = cursor.fetchall()
    assert not duplicates, duplicates


def test_the_order_history_is_always_read_in_the_order_it_happened() -> None:
    """OrderStatusEvent had no ordering, so a read without ORDER BY (a test helper here,
    Order.from_model on an order loaded without the prefetch) got the steps in whatever order
    Postgres returned them: test_transitions failed now and then."""
    from shazlo.orders.models import OrderStatusEvent

    sql = str(OrderStatusEvent.objects.filter(order_id=uuid.uuid4()).query)
    assert 'ORDER BY "orders_orderstatusevent"."id" ASC' in sql
