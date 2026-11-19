"""Stock services: set the count, lock, reserve, release, commit, restock."""

import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory, variant
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.inventory import (
    stock_check,
    stock_commit,
    stock_lock,
    stock_release,
    stock_reserve,
    stock_restock,
    stock_set,
    variants_stocked_elsewhere,
)
from shazlo.orders.models import Inventory, StockReservation
from shazlo.orders.tests.factories import InventoryFactory, OrderFactory

pytestmark = pytest.mark.django_db


def vendor_variant() -> tuple[Any, uuid.UUID]:
    v = variant()
    return VendorCatalogItemFactory.create(variants=[v]), uuid.UUID(v["id"])


def stocked(on_hand: int, reserved: int = 0) -> uuid.UUID:
    row = InventoryFactory.create(on_hand=on_hand, reserved=reserved)
    return row.variant_id


def code_of(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


def row(variant_id: uuid.UUID) -> Inventory:
    return Inventory.objects.get(pk=variant_id)


# --- stock_set --------------------------------------------------------------------------------


def test_the_first_count_creates_the_row_from_the_catalog() -> None:
    product, variant_id = vendor_variant()
    created = stock_set(variant_id, 12)
    assert (created.on_hand, created.reserved, created.version) == (12, 0, 1)
    assert created.product_id == product.pk
    assert created.vendor_id == product.vendor_id


def test_a_variant_that_is_not_in_the_catalog_or_belongs_to_a_link_out_product_is_not_found() -> (
    None
):
    with pytest.raises(ApplicationError) as unknown:
        stock_set(uuid.uuid4(), 5)
    assert unknown.value.extra["code"] == "not_found"
    v = variant()
    CatalogItemFactory.create(variants=[v])  # scraped: not sold here, so no stock to count
    with pytest.raises(ApplicationError) as scraped:
        stock_set(uuid.UUID(v["id"]), 5)
    assert scraped.value.extra["code"] == "not_found"


def test_a_new_count_replaces_the_old_one_and_bumps_the_version() -> None:
    variant_id = stocked(10)
    updated = stock_set(variant_id, 25)
    assert (updated.on_hand, updated.version) == (25, 2)
    assert row(variant_id).on_hand == 25


def test_a_stale_version_is_refused_and_says_what_the_current_one_is() -> None:
    variant_id = stocked(10)
    stock_set(variant_id, 11)  # version is now 2
    with pytest.raises(ApplicationError) as caught:
        stock_set(variant_id, 99, expected_version=1)
    assert caught.value.extra == {"code": "stale_version", "version": 2}
    assert row(variant_id).on_hand == 11
    assert stock_set(variant_id, 12, expected_version=2).on_hand == 12


def test_the_count_cannot_go_below_what_is_reserved() -> None:
    variant_id = stocked(10, reserved=4)
    with pytest.raises(ApplicationError) as caught:
        stock_set(variant_id, 3)
    assert caught.value.extra == {"code": "below_reserved", "reserved": 4}
    assert row(variant_id).on_hand == 10
    assert stock_set(variant_id, 4).on_hand == 4


@pytest.mark.parametrize("bad", [-1, 100_001])
def test_a_nonsense_count_is_refused(bad: int) -> None:
    with pytest.raises(ApplicationError) as caught:
        stock_set(stocked(5), bad)
    assert caught.value.extra["code"] == "validation_error"


@pytest.mark.parametrize("expected_version", [None, 0, 1, 7])
def test_a_variant_that_does_not_exist_is_not_found_whatever_version_the_caller_expected(
    expected_version: int | None,
) -> None:
    with pytest.raises(ApplicationError) as caught:
        stock_set(uuid.uuid4(), 5, expected_version=expected_version)
    assert caught.value.extra == {"code": "not_found"}


def test_another_vendors_variant_is_not_found_before_the_version_is_looked_at() -> None:
    """A variant nobody has counted yet has no row, so there is no version to compare: the owner
    gets the first-count rule (stale_version, version 0) and nobody else learns it exists."""
    product, variant_id = vendor_variant()
    with pytest.raises(ApplicationError) as stranger:
        stock_set(variant_id, 5, expected_version=9, vendor_id=uuid.uuid4())
    assert stranger.value.extra == {"code": "not_found"}
    with pytest.raises(ApplicationError) as owner:
        stock_set(variant_id, 5, expected_version=9, vendor_id=product.vendor_id)
    assert owner.value.extra == {"code": "stale_version", "version": 0}
    assert not Inventory.objects.filter(pk=variant_id).exists()


def test_locking_for_a_vendor_leaves_other_vendors_rows_alone() -> None:
    mine = InventoryFactory.create(on_hand=1)
    theirs = InventoryFactory.create(on_hand=1)
    locks = stock_lock([mine.variant_id, theirs.variant_id], vendor_id=mine.vendor_id)
    assert set(locks) == {str(mine.variant_id)}
    assert set(stock_lock([mine.variant_id, theirs.variant_id])) == {
        str(mine.variant_id),
        str(theirs.variant_id),
    }


def test_the_lock_query_locks_the_rows_and_sorts_them_by_id() -> None:
    """Sorting is what keeps two orders from deadlocking. Postgres usually returns primary key
    order anyway, so a missing ORDER BY would pass every behaviour test; look at the SQL."""
    ids = [stocked(1), stocked(1), stocked(1)]
    with CaptureQueriesContext(connection) as captured:
        stock_lock(ids)
    sql = captured[0]["sql"].upper()
    assert "FOR UPDATE" in sql
    assert "ORDER BY" in sql
    assert sql.index("ORDER BY") < sql.index("FOR UPDATE")


# --- lock, check and reserve ------------------------------------------------------------------


def test_locking_returns_the_rows_that_exist_and_leaves_out_the_rest() -> None:
    a, b = stocked(3), stocked(4)
    locks = stock_lock([b, a, uuid.uuid4()])
    assert set(locks) == {str(a), str(b)}


def test_reserving_holds_units_for_the_order_and_changes_nothing_else() -> None:
    variant_id = stocked(5)
    order = OrderFactory.create()
    held = stock_reserve(order, {variant_id: 2}, stock_lock([variant_id]))
    assert [(h.variant_id, h.quantity, h.status) for h in held] == [(variant_id, 2, "held")]
    current = row(variant_id)
    assert (current.on_hand, current.reserved, current.version) == (5, 2, 2)


def test_a_reservation_can_carry_an_expiry() -> None:
    variant_id = stocked(5)
    deadline = datetime(2026, 12, 1, tzinfo=UTC)
    (held,) = stock_reserve(
        OrderFactory.create(), {variant_id: 1}, stock_lock([variant_id]), expires_at=deadline
    )
    assert held.expires_at == deadline


def test_one_short_variant_holds_nothing_and_every_short_line_is_listed() -> None:
    plenty, little = stocked(10), stocked(1)
    missing = uuid.uuid4()  # no stock row at all
    order = OrderFactory.create()
    wanted = {plenty: 2, little: 3, missing: 1}
    with pytest.raises(ApplicationError) as caught:
        stock_reserve(order, wanted, stock_lock(wanted))
    assert caught.value.extra["code"] == "stock_unavailable"
    lines = {line["variantId"]: line for line in caught.value.extra["lines"]}
    assert lines[str(little)] == {"variantId": str(little), "wanted": 3, "available": 1}
    assert lines[str(missing)]["available"] == 0
    assert str(plenty) not in lines
    assert row(plenty).reserved == 0  # the plentiful one was not touched either
    assert not StockReservation.objects.exists()


def test_stock_check_alone_changes_nothing() -> None:
    variant_id = stocked(2)
    stock_check(stock_lock([variant_id]), {variant_id: 2})
    with pytest.raises(ApplicationError):
        stock_check(stock_lock([variant_id]), {variant_id: 3})
    assert row(variant_id).reserved == 0


def test_units_already_reserved_by_someone_else_are_not_available() -> None:
    variant_id = stocked(3, reserved=2)
    with pytest.raises(ApplicationError) as caught:
        stock_reserve(OrderFactory.create(), {variant_id: 2}, stock_lock([variant_id]))
    assert caught.value.extra["lines"][0]["available"] == 1


# --- release, commit, restock -----------------------------------------------------------------


def place(variant_id: uuid.UUID, quantity: int) -> Any:
    order = OrderFactory.create()
    stock_reserve(order, {variant_id: quantity}, stock_lock([variant_id]))
    return order


def test_releasing_gives_the_units_back_and_is_safe_to_repeat() -> None:
    variant_id = stocked(5)
    order = place(variant_id, 3)
    assert stock_release(order) == 1
    assert (row(variant_id).on_hand, row(variant_id).reserved) == (5, 0)
    assert StockReservation.objects.get().status == "released"
    assert stock_release(order) == 0  # nothing left to release
    assert row(variant_id).reserved == 0


def test_committing_takes_the_units_off_the_shelf_and_is_safe_to_repeat() -> None:
    variant_id = stocked(5)
    order = place(variant_id, 2)
    assert stock_commit(order) == 1
    current = row(variant_id)
    assert (current.on_hand, current.reserved) == (3, 0)
    assert StockReservation.objects.get().status == "committed"
    assert stock_commit(order) == 0
    assert row(variant_id).on_hand == 3


def test_a_shipped_order_cannot_be_released_afterwards() -> None:
    variant_id = stocked(5)
    order = place(variant_id, 2)
    stock_commit(order)
    assert stock_release(order) == 0
    assert row(variant_id).on_hand == 3  # the units that left are not given back


def test_a_cancelled_order_cannot_be_committed() -> None:
    variant_id = stocked(5)
    order = place(variant_id, 2)
    stock_release(order)
    assert stock_commit(order) == 0
    assert (row(variant_id).on_hand, row(variant_id).reserved) == (5, 0)


def test_an_order_with_several_variants_releases_all_of_them() -> None:
    a, b = stocked(4), stocked(6)
    order = OrderFactory.create()
    wanted = {a: 2, b: 5}
    stock_reserve(order, wanted, stock_lock(wanted))
    assert stock_release(order) == 2
    assert (row(a).reserved, row(b).reserved) == (0, 0)


def test_restocking_puts_returned_units_back_on_the_shelf() -> None:
    variant_id = stocked(3)
    stock_restock({variant_id: 2})
    assert row(variant_id).on_hand == 5


def test_restocking_a_variant_nobody_counts_is_a_quiet_no_op() -> None:
    stock_restock({uuid.uuid4(): 2})
    assert not Inventory.objects.exists()


def test_every_change_bumps_the_version() -> None:
    variant_id = stocked(10)
    assert row(variant_id).version == 1
    order = place(variant_id, 2)  # reserve
    stock_commit(order)  # commit
    stock_restock({variant_id: 1})  # restock
    assert row(variant_id).version == 4


# --- a vendor can only count its own stock -------------------------------------------------


def test_a_vendor_counts_its_own_variant() -> None:
    product, variant_id = vendor_variant()
    counted = stock_set(variant_id, 5, vendor_id=product.vendor_id)
    assert (counted.on_hand, counted.vendor_id) == (5, product.vendor_id)


def test_another_vendors_new_variant_looks_missing_and_nothing_is_created() -> None:
    _, variant_id = vendor_variant()
    with pytest.raises(ApplicationError) as caught:
        stock_set(variant_id, 5, vendor_id=uuid.uuid4())
    assert code_of(caught) == "not_found"
    assert not Inventory.objects.filter(pk=variant_id).exists()


def test_another_vendors_existing_stock_is_left_alone() -> None:
    variant_id = stocked(10)
    before = row(variant_id)
    with pytest.raises(ApplicationError) as caught:
        stock_set(variant_id, 3, vendor_id=uuid.uuid4())
    assert code_of(caught) == "not_found"
    after = row(variant_id)
    assert (after.on_hand, after.version) == (before.on_hand, before.version)


def test_the_owner_of_existing_stock_may_change_it() -> None:
    variant_id = stocked(10)
    owner = row(variant_id).vendor_id
    assert stock_set(variant_id, 3, vendor_id=owner).on_hand == 3


# --- variants_stocked_elsewhere ---------------------------------------------------------------


def test_variants_stocked_elsewhere_names_the_ids_with_a_stock_row_under_another_product() -> None:
    theirs = InventoryFactory.create()  # under its own product
    mine = VendorCatalogItemFactory.create()
    mine_stocked = InventoryFactory.create(product=mine)
    unstocked = uuid.uuid4()
    asked = {str(theirs.variant_id), str(mine_stocked.variant_id), str(unstocked)}
    assert variants_stocked_elsewhere(mine.pk, asked) == {str(theirs.variant_id)}


def test_a_product_is_not_elsewhere_from_its_own_stock() -> None:
    row = InventoryFactory.create()
    assert variants_stocked_elsewhere(row.product_id, {str(row.variant_id)}) == set()


def test_variants_stocked_elsewhere_with_nothing_asked_asks_nothing() -> None:
    with CaptureQueriesContext(connection) as captured:
        assert variants_stocked_elsewhere(uuid.uuid4(), set()) == set()
    assert len(captured) == 0


def test_variants_stocked_elsewhere_is_one_query_on_the_primary_key() -> None:
    rows = [InventoryFactory.create() for _ in range(5)]
    asked = {str(r.variant_id) for r in rows} | {str(uuid.uuid4()) for _ in range(195)}
    with CaptureQueriesContext(connection) as captured:
        found = variants_stocked_elsewhere(uuid.uuid4(), asked)
    assert found == {str(r.variant_id) for r in rows}
    assert len(captured) == 1
    assert "variant_id" in captured[0]["sql"] and " IN (" in captured[0]["sql"]


def test_variants_stocked_elsewhere_answers_in_the_canonical_spelling() -> None:
    row = InventoryFactory.create()
    other = VendorCatalogItemFactory.create()
    spelled = str(row.variant_id).upper()
    assert variants_stocked_elsewhere(other.pk, {spelled}) == {str(row.variant_id)}
