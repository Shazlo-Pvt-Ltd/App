"""What Core knows about a vendor: its status and its commission rate, from the vendor-admin
service's events. A vendor that is not approved disappears from the shop; the rate follows the
vendor, not each product."""

import uuid
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from shazlo.catalog.events import event_receive
from shazlo.catalog.models import CatalogItem, InboxEvent, VendorState
from shazlo.catalog.selectors import (
    ProductFilters,
    product_get,
    product_list,
    vendor_ids_blocked,
)
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory, variant
from shazlo.core.exceptions import ApplicationError

pytestmark = pytest.mark.django_db

VENDOR = uuid.UUID("22222222-2222-2222-2222-222222222222")
OTHER_VENDOR = uuid.UUID("33333333-3333-3333-3333-333333333333")
EFFECTIVE = "2026-11-12T09:30:00+05:30"


def send(event_type: str, payload: dict[str, Any], event_id: uuid.UUID | None = None) -> str:
    return event_receive(
        {
            "event_id": str(event_id or uuid.uuid4()),
            "type": event_type,
            "producer": "vendor",
            "payload": payload,
        }
    )


def status_event(status: str, version: int, vendor: uuid.UUID = VENDOR) -> str:
    return send(
        "vendor.status_changed", {"vendor_id": str(vendor), "status": status, "version": version}
    )


def commission_event(bps: int, version: int, vendor: uuid.UUID = VENDOR) -> str:
    return send(
        "vendor.commission_changed",
        {
            "vendor_id": str(vendor),
            "commission_bps": bps,
            "effective_from": EFFECTIVE,
            "version": version,
        },
    )


def in_shop(vendor: uuid.UUID | None, **fields: Any) -> CatalogItem:
    """A product that is in the feed. `vendor=None` is a scraped item with no vendor."""
    if vendor is None:
        return CatalogItemFactory.create(feed_eligible=True, variants=[variant()], **fields)
    return VendorCatalogItemFactory.create(
        vendor_id=vendor, feed_eligible=True, variants=[variant()], in_stock=True, **fields
    )


def published(vendor: uuid.UUID, product: uuid.UUID, commission_bps: int, version: int) -> str:
    return send(
        "product.published",
        {
            "product_id": str(product),
            "vendor_id": str(vendor),
            "vendor_name": "Asha Textiles",
            "commission_bps": commission_bps,
            "title": "Kurta",
            "category_slug": "kurtas",
            "category_name": "Kurtas",
            "gender": "women",
            "min_price_paise": 79900,
            "max_price_paise": 79900,
            "variants": [
                {
                    "variant_id": str(uuid.uuid4()),
                    "price_paise": 79900,
                    "mrp_paise": 79900,
                }
            ],
            "version": version,
        },
    )


# --- status ---------------------------------------------------------------------------------


def test_a_vendor_nobody_has_said_anything_about_is_approved() -> None:
    assert vendor_ids_blocked({VENDOR}) == set()


@pytest.mark.parametrize("status", ["applied", "under_review", "rejected", "suspended"])
def test_a_vendor_that_is_not_approved_is_blocked(status: str) -> None:
    assert status_event(status, 1) == "accepted"
    assert vendor_ids_blocked({VENDOR, OTHER_VENDOR}) == {VENDOR}


def test_an_approved_vendor_is_not_blocked() -> None:
    status_event("approved", 1)
    assert vendor_ids_blocked({VENDOR}) == set()


def test_a_suspended_vendor_can_be_approved_again() -> None:
    status_event("suspended", 1)
    status_event("approved", 2)
    assert vendor_ids_blocked({VENDOR}) == set()


def test_an_older_status_event_changes_nothing() -> None:
    status_event("suspended", 5)
    assert status_event("approved", 4) == "stale"
    assert status_event("approved", 5) == "stale"  # not newer either
    assert vendor_ids_blocked({VENDOR}) == {VENDOR}


def test_the_same_event_twice_is_recognised_as_a_duplicate() -> None:
    event_id = uuid.uuid4()
    payload = {"vendor_id": str(VENDOR), "status": "suspended", "version": 1}
    assert send("vendor.status_changed", payload, event_id) == "accepted"
    assert send("vendor.status_changed", payload, event_id) == "duplicate"
    assert InboxEvent.objects.filter(pk=event_id).count() == 1


@pytest.mark.parametrize(
    "payload",
    [
        {"vendor_id": str(VENDOR), "status": "banished", "version": 1},
        {"vendor_id": str(VENDOR), "version": 1},
        {"status": "suspended", "version": 1},
        {"vendor_id": "not-a-uuid", "status": "suspended", "version": 1},
        {"vendor_id": str(VENDOR), "status": "suspended", "version": 0},
    ],
)
def test_a_bad_status_event_is_refused_and_stores_nothing(payload: dict[str, Any]) -> None:
    with pytest.raises(ApplicationError) as error:
        send("vendor.status_changed", payload)
    assert error.value.extra["code"] == "invalid_event"
    assert VendorState.objects.count() == 0
    assert InboxEvent.objects.count() == 0


# --- the shop hides a blocked vendor --------------------------------------------------------


def test_a_blocked_vendors_products_leave_the_feed_and_come_back() -> None:
    blocked = in_shop(VENDOR)
    other = in_shop(OTHER_VENDOR)
    scraped = in_shop(None)

    status_event("suspended", 1)
    visible = set(product_list(ProductFilters()).values_list("pk", flat=True))
    assert visible == {other.pk, scraped.pk}
    assert product_get(blocked.pk) is None
    assert product_get(other.pk) is not None

    status_event("approved", 2)
    visible = set(product_list(ProductFilters()).values_list("pk", flat=True))
    assert visible == {blocked.pk, other.pk, scraped.pk}
    assert product_get(blocked.pk) is not None


def test_scraped_items_with_no_vendor_are_never_hidden_by_this() -> None:
    """A NULL vendor id must not fall out of the list: in SQL, NOT (NULL IN (...)) is not true."""
    scraped = in_shop(None)
    status_event("suspended", 1)
    assert product_list(ProductFilters()).filter(pk=scraped.pk).exists()


# --- commission -----------------------------------------------------------------------------


def test_a_commission_change_moves_every_product_of_that_vendor_only() -> None:
    mine = [in_shop(VENDOR, commission_bps=1500) for _ in range(2)]
    theirs = in_shop(OTHER_VENDOR, commission_bps=1500)

    assert commission_event(1200, 1) == "accepted"

    for item in [*mine, theirs]:
        item.refresh_from_db()
    assert [item.commission_bps for item in mine] == [1200, 1200]
    assert theirs.commission_bps == 1500
    state = VendorState.objects.get(pk=VENDOR)
    assert (state.commission_bps, state.commission_version) == (1200, 1)
    assert state.commission_effective_from is not None


def test_an_older_commission_event_changes_nothing() -> None:
    item = in_shop(VENDOR, commission_bps=1500)
    commission_event(1200, 3)
    assert commission_event(900, 2) == "stale"
    item.refresh_from_db()
    assert item.commission_bps == 1200


def test_status_and_commission_have_separate_versions() -> None:
    """If one counter is shared, a commission change made before a status change may arrive
    after it. It is still the newest commission news, so it must not be thrown away."""
    status_event("approved", 3)
    assert commission_event(1000, 2) == "accepted"
    state = VendorState.objects.get(pk=VENDOR)
    assert (state.status_version, state.commission_version) == (3, 2)


@pytest.mark.parametrize("bps", [-1, 10001])
def test_a_commission_outside_zero_to_one_hundred_percent_is_refused(bps: int) -> None:
    with pytest.raises(ApplicationError):
        commission_event(bps, 1)
    assert VendorState.objects.count() == 0


def test_a_product_published_later_takes_the_vendors_rate_not_its_own_copy() -> None:
    """The product event carries a copy of the rate made when it was written. If it arrives after
    a newer commission change it must not undo it, or one vendor's items would carry two rates
    and checkout would refuse them."""
    commission_event(1200, 1)
    product = uuid.uuid4()
    assert published(VENDOR, product, commission_bps=1500, version=1) == "accepted"
    assert CatalogItem.objects.get(pk=product).commission_bps == 1200


def test_a_product_published_for_a_vendor_with_no_rate_on_file_keeps_its_own() -> None:
    product = uuid.uuid4()
    published(VENDOR, product, commission_bps=1500, version=1)
    assert CatalogItem.objects.get(pk=product).commission_bps == 1500


# --- the vendor's row is locked by a publish --------------------------------------------------


def test_publishing_for_a_vendor_creates_a_default_row_that_changes_nothing() -> None:
    """A publish locks the vendor's row, creating it first if there is none. A default row
    (approved, no rate, both versions 0) means exactly what no row means: `_blocked_vendors` only
    looks for statuses other than approved (and the partial index on it only holds those),
    `_commission_for` falls back to the event's rate while the row has none, and the first status
    or commission event of any version is newer than version 0."""
    product = uuid.uuid4()
    assert published(VENDOR, product, commission_bps=1500, version=1) == "accepted"

    state = VendorState.objects.get(pk=VENDOR)
    assert (state.status, state.status_version) == ("approved", 0)
    assert (state.commission_bps, state.commission_version) == (None, 0)
    assert vendor_ids_blocked({VENDOR}) == set()
    assert product_get(product) is not None
    assert CatalogItem.objects.get(pk=product).commission_bps == 1500  # its own copy, as before
    assert status_event("suspended", 1) == "accepted"  # versions still start at 1
    assert commission_event(1200, 1) == "accepted"
    assert CatalogItem.objects.get(pk=product).commission_bps == 1200


def test_a_publish_that_is_refused_leaves_no_vendor_row_behind() -> None:
    mine = uuid.uuid4()
    published(VENDOR, mine, commission_bps=1500, version=1)
    with pytest.raises(ApplicationError):  # another vendor's product: refused whole
        published(OTHER_VENDOR, mine, commission_bps=1500, version=2)
    assert not VendorState.objects.filter(pk=OTHER_VENDOR).exists()


def locked_in_order(sql: list[str]) -> list[str]:
    """Which locks a handler took, in the order it took them, from the SQL it ran."""
    found = []
    for statement in sql:
        if "pg_advisory_xact_lock" in statement:
            found.append("product")
        elif 'FROM "catalog_vendorstate"' in statement and "FOR UPDATE" in statement:
            found.append("vendor")
        elif 'FROM "catalog_catalogitem"' in statement and "FOR UPDATE" in statement:
            found.append("item")
        elif (
            statement.startswith('UPDATE "catalog_catalogitem"')
            and '"vendor_id" =' in (statement.split(" WHERE ")[-1])
        ):
            found.append("items updated")  # the commission change's UPDATE ... WHERE vendor_id
    return [lock for i, lock in enumerate(found) if lock not in found[:i]]


def run(call: Any) -> list[str]:
    with CaptureQueriesContext(connection) as captured:
        call()
    return locked_in_order([q["sql"] for q in captured])


def test_every_handler_takes_the_locks_in_one_order() -> None:
    """The order is: the product (advisory lock), then the vendor's row, then the product's row.
    A publish needs all three; the commission change takes the vendor's row first and then
    updates the vendor's products, so a publish must not take a product row before the vendor
    row (it would wait for the change while the change waits for it). Unpublish never takes the
    vendor's row, and the status event takes nothing else, so neither can close a cycle."""
    product = uuid.uuid4()
    published(VENDOR, product, commission_bps=1500, version=1)  # so the rows below exist

    assert run(lambda: published(VENDOR, product, commission_bps=1500, version=2)) == [
        "product",
        "vendor",
        "item",
    ]
    assert run(lambda: published(VENDOR, uuid.uuid4(), commission_bps=1500, version=1)) == [
        "product",
        "vendor",
        "item",
    ]
    assert run(lambda: commission_event(1200, 1)) == ["vendor", "items updated"]
    assert run(lambda: status_event("suspended", 1)) == ["vendor"]
    unpublish = {"product_id": str(product), "reason": "archived", "version": 3}
    assert run(lambda: send("product.unpublished", unpublish)) == ["product", "item"]
