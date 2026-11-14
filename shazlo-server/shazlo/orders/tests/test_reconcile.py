"""Reconciliation: which versions Core holds, and telling the vendor-admin service about orders
again when it has lost track of them."""

import uuid

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from shazlo.orders.models import Inventory, Order, OutboxEvent
from shazlo.orders.resend import orders_resend
from shazlo.orders.selectors import (
    KIND_INVENTORY,
    KIND_ORDER,
    VersionCursor,
    versions_page,
)
from shazlo.orders.tests.factories import InventoryFactory
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import make_serviceable, place_order
from shazlo.orders.transitions import order_confirm

pytestmark = pytest.mark.django_db

BOTH = (KIND_ORDER, KIND_INVENTORY)
MAX_PAGES = 200  # far more than any test needs: a cursor that stalls fails instead of hanging


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def everything(kinds: tuple[str, ...] = BOTH, limit: int = 100) -> list[tuple[str, uuid.UUID, int]]:
    """Walk every page and return all rows as (kind, id, version)."""
    rows: list[tuple[str, uuid.UUID, int]] = []
    cursor: VersionCursor | None = None
    for _ in range(MAX_PAGES):
        page = versions_page(kinds, after=cursor, limit=limit)
        rows += [(r.kind, r.id, r.version) for r in page.items]
        if page.next_cursor is None:
            return rows
        cursor = page.next_cursor
    raise AssertionError("the cursor never reaches a last page")


# --- versions ----------------------------------------------------------------------------------


def test_with_nothing_stored_there_is_nothing_to_list() -> None:
    page = versions_page(BOTH, after=None, limit=10)
    assert (page.items, page.next_cursor) == ([], None)


def test_orders_and_stock_are_listed_with_their_current_versions() -> None:
    order, variant_id = place_order()
    order_confirm(order.pk)  # version 2
    rows = everything()
    assert (KIND_ORDER, order.pk, 2) in rows
    assert (KIND_INVENTORY, variant_id, Inventory.objects.get(pk=variant_id).version) in rows


def test_a_kind_can_be_asked_for_alone() -> None:
    place_order()
    assert {kind for kind, _, _ in everything((KIND_ORDER,))} == {KIND_ORDER}
    assert {kind for kind, _, _ in everything((KIND_INVENTORY,))} == {KIND_INVENTORY}


@pytest.mark.parametrize("limit", [1, 2, 3, 5])
def test_paging_visits_every_row_once_whatever_the_page_size(limit: int) -> None:
    for _ in range(3):
        place_order()
    InventoryFactory.create_batch(2)
    whole = everything(limit=1000)
    paged = everything(limit=limit)
    assert paged == whole
    assert len(paged) == len({(kind, ident) for kind, ident, _ in paged})  # no row twice


def test_a_full_page_that_is_also_the_last_has_no_next_cursor() -> None:
    InventoryFactory.create_batch(3)
    page = versions_page((KIND_INVENTORY,), after=None, limit=3)
    assert len(page.items) == 3
    assert page.next_cursor is None


def test_pages_come_in_id_order_orders_before_stock() -> None:
    for _ in range(2):
        place_order()
    rows = everything(limit=2)
    kinds = [kind for kind, _, _ in rows]
    assert kinds == sorted(kinds, key=BOTH.index)
    for kind in BOTH:
        ids = [str(ident) for k, ident, _ in rows if k == kind]
        assert ids == sorted(ids)


# --- resend --------------------------------------------------------------------------------------


def test_resending_an_order_writes_a_fresh_full_snapshot_at_a_higher_version() -> None:
    order, _ = place_order()
    before = Order.objects.get(pk=order.pk).version
    outbox_before = OutboxEvent.objects.filter(aggregate_id=order.pk).count()

    assert orders_resend([order.pk]) == 1

    refreshed = Order.objects.get(pk=order.pk)
    assert refreshed.version == before + 1  # a copy at the same version would be called stale
    newest = OutboxEvent.objects.filter(aggregate_id=order.pk).order_by("created_at", "id").last()
    assert newest is not None
    assert newest.type == "order.placed"
    assert newest.version == refreshed.version
    assert newest.payload["items"] and newest.payload["customer_phone"]  # the full snapshot
    assert OutboxEvent.objects.filter(aggregate_id=order.pk).count() == outbox_before + 1


def test_the_snapshot_shows_the_orders_current_status() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    orders_resend([order.pk])
    newest = OutboxEvent.objects.filter(aggregate_id=order.pk).order_by("created_at", "id").last()
    assert newest is not None and newest.payload["status"] == "confirmed"


def test_unknown_ids_are_ignored_and_not_counted() -> None:
    order, _ = place_order()
    assert orders_resend([order.pk, uuid.uuid4(), uuid.uuid4()]) == 1


def test_an_id_given_twice_is_resent_once() -> None:
    order, _ = place_order()
    before = Order.objects.get(pk=order.pk).version
    assert orders_resend([order.pk, order.pk]) == 1
    assert Order.objects.get(pk=order.pk).version == before + 1


def test_nothing_to_resend_does_nothing() -> None:
    assert orders_resend([]) == 0
    assert not OutboxEvent.objects.exists()


def test_the_orders_are_locked_in_id_order_whatever_order_they_were_asked_for_in() -> None:
    """A deadlock cannot be made to happen on demand, so check the thing that prevents it: the
    statement that locks the orders sorts them by id first."""
    first, _ = place_order()
    second, _ = place_order()
    with CaptureQueriesContext(connection) as captured:
        orders_resend([max(first.pk, second.pk), min(first.pk, second.pk)])
    locking = [q["sql"] for q in captured if "FOR UPDATE" in q["sql"]]
    assert len(locking) == 1
    assert 0 <= locking[0].index("ORDER BY") < locking[0].index("FOR UPDATE")


@pytest.mark.django_db(transaction=True)
def test_two_resends_of_the_same_orders_in_opposite_order_do_not_deadlock() -> None:
    first, _ = place_order()
    second, _ = place_order()
    results = in_parallel(
        [
            lambda: orders_resend([first.pk, second.pk]),
            lambda: orders_resend([second.pk, first.pk]),
        ]
    )
    assert results == [2, 2], results
    for order in (first, second):
        assert Order.objects.get(pk=order.pk).version == order.version + 2
