"""Approving a return while someone checks out the same variants (real threads, real locks)."""

import threading
import time
import uuid
from typing import Any

import pytest

from shazlo.orders import inventory
from shazlo.orders.checkout import order_place
from shazlo.orders.models import Inventory, Order, Return
from shazlo.orders.returns import return_decide, return_request
from shazlo.orders.services import cart_add
from shazlo.orders.stock import Stock
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.orders.transitions import order_confirm, order_deliver, order_ship
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def test_approving_a_return_while_someone_checks_out_the_same_variants_does_not_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """return_decide restocked one line at a time, in the order the customer listed them, each
    taking a row lock held to the end of the transaction. Returning [HIGH, LOW] while another
    shopper checked out [LOW, HIGH] (locked in ascending order) deadlocked, and Postgres
    aborted one of them with a 500."""
    vendor = uuid.uuid4()
    variants = [
        shop(stock=50, vendor_id=vendor, returnable=True, return_window_days=7)[1] for _ in range(2)
    ]
    low, high = sorted(variants, key=str)

    buyer = customer()
    cart_add(buyer, high, 1)
    cart_add(buyer, low, 1)
    (order,) = order_place(
        buyer,
        address_id=AddressFactory.create(user=buyer).pk,
        payment_method="cod",
        idempotency_key="r",
    )
    order_confirm(order.pk)
    order_ship(order.pk)
    order_deliver(order.pk)
    items = {i.variant_id: i.pk for i in order.items.all()}
    return_request(buyer, order.pk, [items[high], items[low]], "does not fit")
    return_id = Return.objects.get(order=order).pk

    shopper = customer()
    cart_add(shopper, low, 1)
    cart_add(shopper, high, 1)
    shopper_address = AddressFactory.create(user=shopper)

    # Hold the approval after its first restock, so the checkout runs into whatever it holds.
    first_restock_done = threading.Event()
    real_restock = inventory.restock

    def slow_restock(stock: Stock, quantity: int) -> Stock:
        result = real_restock(stock, quantity)
        if not first_restock_done.is_set():
            first_restock_done.set()
            time.sleep(1.0)
        return result

    monkeypatch.setattr(inventory, "restock", slow_restock)

    def approve() -> Any:
        return return_decide(return_id, approve=True)

    def checkout() -> Any:
        assert first_restock_done.wait(timeout=10)
        return order_place(
            shopper, address_id=shopper_address.pk, payment_method="cod", idempotency_key="c"
        )

    results = in_parallel([approve, checkout])

    assert not [r for r in results if isinstance(r, BaseException)], results
    assert Order.objects.get(pk=order.pk).status == "returned"
    # 50 at the start, 1 shipped to the buyer and returned, 1 now held for the shopper.
    assert [(row.on_hand, row.reserved) for row in Inventory.objects.order_by("pk")] == [
        (50, 1),
        (50, 1),
    ]
