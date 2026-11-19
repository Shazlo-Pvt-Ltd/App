"""Bulk stock counts racing each other and checkout, on real connections.

Checkout locks the stock rows of a cart in ascending variant id order. A bulk call used to lock
its rows one at a time in the caller's order and hold them to the end, so two legal calls with
the rows `[low, high]` and `[high, low]` deadlocked, and so did a bulk call and a checkout that
shared two variants. Postgres breaks such a cycle by killing one transaction, which here was a 500
for a perfectly legal request.

Each test makes the interleaving certain instead of likely: a hook holds every call for half a
second after its first row, long enough for the other call to take the row it takes first. Under
the old code both deadlock every time. A hung thread fails the test (the helper joins with a
timeout, and every barrier has one) instead of hanging the suite.
"""

import threading
import time
import uuid
from typing import Any

import pytest
from django.db import OperationalError, connection, transaction
from django.test import Client

from shazlo.api.internal import stock_commands
from shazlo.api.tests.internal_support import VENDOR_USER, as_vendor, command
from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.orders.checkout import order_place
from shazlo.orders.inventory import stock_lock
from shazlo.orders.models import Inventory, Order
from shazlo.orders.services import cart_add
from shazlo.orders.tests.factories import InventoryFactory
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import IMAGE, customer, make_serviceable, shop
from shazlo.users.tests.factories import AddressFactory

pytestmark = [
    pytest.mark.django_db(transaction=True),
    pytest.mark.usefixtures("internal_secret"),
]

BULK = "/internal/v1/inventory/bulk"
HOLD_SECONDS = 0.5


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def two_variants_of_one_vendor() -> tuple[uuid.UUID, uuid.UUID, uuid.UUID]:
    """The vendor, then its two variants, lowest id first (the order checkout locks them in)."""
    product, first = shop(stock=10)
    _, second = shop(stock=10, vendor_id=product.vendor_id)
    assert product.vendor_id is not None
    low, high = sorted([first, second])
    return product.vendor_id, low, high


def hold_after_the_first_row(monkeypatch: pytest.MonkeyPatch, *, wait: Any = None) -> None:
    """Make each bulk call stop for a moment after its first row, holding what it has locked."""
    real = stock_commands.stock_set
    seen = threading.local()

    def stock_set_then_hold(*args: Any, **kwargs: Any) -> Any:
        row = real(*args, **kwargs)
        if not getattr(seen, "held", False):
            seen.held = True
            if wait is not None:
                wait()
            time.sleep(HOLD_SECONDS)
        return row

    monkeypatch.setattr(stock_commands, "stock_set", stock_set_then_hold)


def bulk(vendor: uuid.UUID, order: list[uuid.UUID], key: str) -> Any:
    rows = [{"variant_id": str(v), "on_hand": 7, "expected_version": 1} for v in order]
    return command(
        Client(raise_request_exception=False),
        "POST",
        BULK,
        as_vendor(vendor, rows=rows),
        actor=VENDOR_USER,
        key=key,
    )


def test_two_bulk_calls_with_the_rows_in_opposite_orders_do_not_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    vendor, low, high = two_variants_of_one_vendor()
    hold_after_the_first_row(monkeypatch)

    results = in_parallel(
        [lambda: bulk(vendor, [low, high], "k-up"), lambda: bulk(vendor, [high, low], "k-down")]
    )

    statuses = [getattr(r, "status_code", repr(r)) for r in results]
    assert statuses == [200, 200], statuses
    # One call went first and counted both rows; the other found both versions moved on.
    outcomes = {tuple(r["ok"] for r in call.json()["results"]) for call in results}
    assert outcomes == {(True, True), (False, False)}


def test_a_bulk_call_cannot_make_a_checkout_fail_with_a_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The checkout's own step: lock the cart's stock rows in ascending order, in a transaction.
    The bulk call asks for the rows highest first."""
    vendor, low, high = two_variants_of_one_vendor()
    meeting = threading.Barrier(2, timeout=10)
    hold_after_the_first_row(monkeypatch, wait=meeting.wait)

    def checkout_step() -> str:
        meeting.wait()  # the bulk call has locked what it needs and is holding it
        try:
            with transaction.atomic():
                stock_lock([low, high])
        except OperationalError as error:
            return f"checkout failed: {str(error).splitlines()[0]}"
        return "checkout ok"

    bulk_result, checkout_result = in_parallel(
        [lambda: bulk(vendor, [high, low], "k-bulk"), checkout_step]
    )

    assert checkout_result == "checkout ok", (checkout_result, bulk_result)
    assert getattr(bulk_result, "status_code", None) == 200


def test_a_real_checkout_and_a_bulk_call_over_the_same_two_variants_do_not_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    vendor, low, high = two_variants_of_one_vendor()
    user = customer()
    cart_add(user, low, 1)
    cart_add(user, high, 1)
    address = AddressFactory.create(user=user)
    hold_after_the_first_row(monkeypatch)

    def checkout() -> Any:
        return order_place(
            user, address_id=address.pk, payment_method="cod", idempotency_key=uuid.uuid4().hex
        )

    bulk_result, checkout_result = in_parallel([lambda: bulk(vendor, [high, low], "k-b"), checkout])

    assert not isinstance(checkout_result, BaseException), checkout_result
    assert getattr(bulk_result, "status_code", None) == 200
    assert Order.objects.count() == 1
    assert Inventory.objects.get(pk=low).reserved == 1
    assert Inventory.objects.get(pk=high).reserved == 1


# --- rows of another vendor ---------------------------------------------------------------------
#
# A vendor-scoped call pre-locks only its own vendor's rows (stock_lock(vendor_id=...)). Looking up
# the row of a variant it was not allowed to touch used to lock that row too, outside the ascending
# order, so a bulk call naming a foreign row in the middle of its list could wait on a checkout
# that waits on it, and two vendors naming each other's rows could wait on each other.

ADMIN = "admin_user:aaaaaaaa-0000-4000-8000-000000000001"
V1 = uuid.UUID("11111111-aaaa-4aaa-8aaa-111111111111")
V2 = uuid.UUID("22222222-bbbb-4bbb-8bbb-222222222222")
A1 = uuid.UUID("10000000-0000-4000-8000-000000000001")  # vendor 1
F = uuid.UUID("20000000-0000-4000-8000-000000000002")  # vendor 2, sorts between vendor 1's rows
A2 = uuid.UUID("30000000-0000-4000-8000-000000000003")  # vendor 1


def stocked(vendor_id: uuid.UUID, variant_id: uuid.UUID, on_hand: int = 10) -> None:
    product = VendorCatalogItemFactory.create(
        variants=[variant(79900, id=str(variant_id))], images=IMAGE, vendor_id=vendor_id
    )
    InventoryFactory.create(
        variant_id=variant_id, product=product, vendor_id=vendor_id, on_hand=on_hand
    )


def count(variant_id: uuid.UUID, version: int = 1) -> dict[str, Any]:
    return {"variant_id": str(variant_id), "on_hand": 7, "expected_version": version}


def bulk_rows(vendor: uuid.UUID | None, rows: list[dict[str, Any]], key: str, actor: str) -> Any:
    body = as_vendor(vendor, rows=rows) if vendor is not None else {"rows": rows}
    return command(Client(raise_request_exception=False), "POST", BULK, body, actor=actor, key=key)


def checkout_locking(rows: list[uuid.UUID], meeting: threading.Barrier) -> Any:
    """What a checkout does with a cart: lock its stock rows, ascending, in a transaction."""

    def step() -> str:
        meeting.wait()
        try:
            with transaction.atomic():
                stock_lock(rows)
        except OperationalError as error:
            return f"checkout failed: {str(error).splitlines()[0]}"
        return "checkout ok"

    return step


def test_a_vendor_bulk_naming_another_vendors_row_cannot_deadlock_with_a_checkout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Vendor 1 lists [A1, F (vendor 2's), A2]. It pre-locks A1 and A2; F must not be locked at
    all. A checkout of {F, A2} locks F then A2 and would otherwise wait for the call, which
    holds A2 and wants F."""
    stocked(V1, A1)
    stocked(V2, F)
    stocked(V1, A2)
    meeting = threading.Barrier(2, timeout=10)
    hold_after_the_first_row(monkeypatch, wait=meeting.wait)

    bulk_result, checkout_result = in_parallel(
        [
            lambda: bulk_rows(V1, [count(A1), count(F, 0), count(A2)], "k-s1", VENDOR_USER),
            checkout_locking([F, A2], meeting),
        ]
    )

    status = getattr(bulk_result, "status_code", bulk_result)
    assert checkout_result == "checkout ok", (checkout_result, status)
    assert status == 200, status
    codes = [r.get("code") for r in bulk_result.json()["results"]]
    assert codes == [None, "not_found", None]  # F still looks missing to vendor 1


def test_two_vendors_bulk_calls_each_naming_a_row_of_the_other_do_not_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Vendor 1 lists [A1, F, A2], vendor 2 lists [F, A2]: each pre-locks its own rows, then
    reached for the other's through the row lookup."""
    stocked(V1, A1)
    stocked(V2, F)
    stocked(V1, A2)
    real = stock_commands.stock_set
    meeting = threading.Barrier(2, timeout=10)

    def hold(variant_id: uuid.UUID, *args: Any, **kwargs: Any) -> Any:
        result = real(variant_id, *args, **kwargs)
        if variant_id == A1:  # vendor 1 has locked A1 and A2 and is on its first row
            meeting.wait()
            time.sleep(HOLD_SECONDS)
        return result

    monkeypatch.setattr(stock_commands, "stock_set", hold)

    def vendor_two() -> Any:
        meeting.wait()
        return bulk_rows(V2, [count(F), count(A2, 0)], "k-s1b-2", VENDOR_USER)

    one, two = in_parallel(
        [
            lambda: bulk_rows(V1, [count(A1), count(F, 0), count(A2)], "k-s1b-1", VENDOR_USER),
            vendor_two,
        ]
    )

    statuses = (getattr(one, "status_code", one), getattr(two, "status_code", two))
    assert statuses == (200, 200), statuses
    assert [r.get("code") for r in two.json()["results"]] == [None, "not_found"]


def test_a_vendor_call_does_not_wait_for_the_lock_on_another_vendors_row() -> None:
    stocked(V1, A1)
    stocked(V2, F)
    holding, release = threading.Event(), threading.Event()
    answered: list[Any] = []

    def other_vendors_checkout() -> None:
        try:
            with transaction.atomic():
                stock_lock([F])
                holding.set()
                release.wait(20)
        finally:
            connection.close()

    def vendor_one(call: Any) -> None:
        try:
            answered.append(call())
        finally:
            connection.close()

    holder = threading.Thread(target=other_vendors_checkout)
    holder.start()
    assert holding.wait(10)
    single = lambda: command(  # noqa: E731
        Client(raise_request_exception=False),
        "PUT",
        f"/internal/v1/inventory/{F}",
        as_vendor(V1, on_hand=5, expected_version=1),
        actor=VENDOR_USER,
    )
    in_bulk = lambda: bulk_rows(V1, [count(A1), count(F)], "k-s2", VENDOR_USER)  # noqa: E731
    workers = [threading.Thread(target=vendor_one, args=(call,)) for call in (single, in_bulk)]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join(timeout=3)
    still_waiting = [w.is_alive() for w in workers]
    release.set()
    for worker in workers:
        worker.join(timeout=20)
    holder.join(timeout=20)
    assert still_waiting == [False, False], "a call for vendor 1 waited on vendor 2's row lock"
    assert Inventory.objects.get(pk=F).on_hand == 10  # and changed nothing of vendor 2's


def test_an_admin_bulk_locks_every_row_it_names_in_ascending_order_before_any_change(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An admin may touch any vendor's rows, so for an admin nothing is filtered: all of them are
    locked up front, lowest id first, in one acquisition, and no deadlock with a checkout."""
    stocked(V1, A1)
    stocked(V2, F)
    stocked(V1, A2)
    seen: list[tuple[str, Any]] = []
    real_lock, real_set = stock_commands.stock_lock, stock_commands.stock_set

    def lock(variant_ids: Any, **kwargs: Any) -> Any:
        variant_ids = list(variant_ids)
        seen.append(("lock", (sorted(variant_ids), kwargs.get("vendor_id"))))
        return real_lock(variant_ids, **kwargs)

    def set_one(variant_id: uuid.UUID, *args: Any, **kwargs: Any) -> Any:
        seen.append(("set", variant_id))
        return real_set(variant_id, *args, **kwargs)

    monkeypatch.setattr(stock_commands, "stock_lock", lock)
    monkeypatch.setattr(stock_commands, "stock_set", set_one)
    rows = [count(A2), count(F), count(A1)]  # asked highest first
    response = bulk_rows(None, rows, "k-admin", ADMIN)
    assert response.status_code == 200
    assert [r["ok"] for r in response.json()["results"]] == [True, True, True]
    assert [kind for kind, _ in seen] == ["lock", "set", "set", "set"]
    assert seen[0][1] == ([A1, F, A2], None)  # all three, no vendor filter
    assert [v for kind, v in seen if kind == "set"] == [A1, F, A2]  # ascending, as locked


def test_an_admin_bulk_and_a_checkout_over_rows_of_two_vendors_do_not_deadlock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stocked(V1, A1)
    stocked(V2, F)
    stocked(V1, A2)
    meeting = threading.Barrier(2, timeout=10)
    hold_after_the_first_row(monkeypatch, wait=meeting.wait)

    bulk_result, checkout_result = in_parallel(
        [
            lambda: bulk_rows(None, [count(A2), count(F), count(A1)], "k-admin-2", ADMIN),
            checkout_locking([F, A2], meeting),
        ]
    )

    assert checkout_result == "checkout ok", checkout_result
    assert getattr(bulk_result, "status_code", None) == 200
