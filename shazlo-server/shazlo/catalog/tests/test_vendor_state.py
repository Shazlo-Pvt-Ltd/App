"""What Core knows about a vendor: its status and its commission rate, from the vendor portal's
events. A vendor that is not approved disappears from the shop; the rate follows the vendor, not
each product."""

import uuid
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from shazlo.catalog.events import event_receive
from shazlo.catalog.models import BrandProfile, CatalogItem, InboxEvent, VendorState
from shazlo.catalog.selectors import (
    ProductFilters,
    is_buyable,
    product_get,
    product_list,
    products_visible,
    vendor_ids_blocked,
)
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory, variant
from shazlo.catalog.tests.test_events import (
    BRAND,
    OTHER_VENDOR,
    VENDOR_ID,
    WHEN,
    a_variant,
    brand_published,
    brand_unpublished,
    commission_changed,
    envelope,
    unpublished,
)
from shazlo.catalog.tests.test_events import published as product_payload
from shazlo.core.exceptions import ApplicationError

pytestmark = pytest.mark.django_db

VENDOR = VENDOR_ID


def status_payload(status: str, vendor: uuid.UUID = VENDOR) -> dict[str, Any]:
    return {"vendor_id": str(vendor), "status": status, "changed_at": WHEN}


def status_event(status: str, version: int, vendor: uuid.UUID = VENDOR) -> str:
    return event_receive(
        envelope(status_payload(status, vendor), "vendor.status_changed", version=version)
    )


def commission_event(bps: int, version: int, vendor: uuid.UUID = VENDOR) -> str:
    return event_receive(commission_changed(bps, version=version, vendor_id=vendor))


def in_shop(vendor: uuid.UUID | None, **fields: Any) -> CatalogItem:
    """A product that is in the feed. `vendor=None` is a scraped item with no vendor."""
    if vendor is None:
        return CatalogItemFactory.create(feed_eligible=True, variants=[variant()], **fields)
    return VendorCatalogItemFactory.create(
        vendor_id=vendor, feed_eligible=True, variants=[variant()], in_stock=True, **fields
    )


def published(vendor: uuid.UUID, product: uuid.UUID, version: int) -> str:
    payload = product_payload(
        product_id=str(product),
        vendor_id=str(vendor),
        variants=[a_variant(1, variant_id=str(uuid.uuid4()))],
    )
    return event_receive(envelope(payload, version=version))


def brand_page(vendor: uuid.UUID = VENDOR) -> None:
    """A published brand profile, written directly so that no event touches the vendor's row."""
    BrandProfile.objects.create(
        vendor_id=vendor, published=True, slug="asha-textiles", brand_name=BRAND, categories=["K"]
    )


# --- status ---------------------------------------------------------------------------------


def test_a_vendor_nobody_has_said_anything_about_is_approved() -> None:
    assert vendor_ids_blocked({VENDOR}) == set()


@pytest.mark.parametrize("status", ["rejected", "suspended"])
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
    event = envelope(status_payload("suspended"), "vendor.status_changed", event_id=event_id)
    assert event_receive(event) == "accepted"
    assert event_receive(event) == "duplicate"
    assert InboxEvent.objects.filter(pk=event_id).count() == 1


def _bad_status_events() -> dict[str, dict[str, Any]]:
    good = status_payload("suspended")
    without_status = {k: v for k, v in good.items() if k != "status"}
    without_vendor = {k: v for k, v in good.items() if k != "vendor_id"}
    without_time = {k: v for k, v in good.items() if k != "changed_at"}
    kind = "vendor.status_changed"
    return {
        "an unknown status": envelope(good | {"status": "banished"}, kind),
        "a status that is no longer sent": envelope(good | {"status": "under_review"}, kind),
        "no status": envelope(without_status, kind),
        "no vendor": envelope(without_vendor, kind),
        "a vendor id that is not a uuid": envelope(good | {"vendor_id": "not-a-uuid"}, kind),
        "no time of the change": envelope(without_time, kind),
        "version 0": envelope(good, kind, version=0),
    }


@pytest.mark.parametrize("event", _bad_status_events().values(), ids=_bad_status_events().keys())
def test_a_bad_status_event_is_refused_and_stores_nothing(event: dict[str, Any]) -> None:
    with pytest.raises(ApplicationError) as error:
        event_receive(event)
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
    assert visible == {other.pk}
    assert product_get(blocked.pk) is None
    assert product_get(other.pk) is not None
    assert product_get(scraped.pk) is not None

    status_event("approved", 2)
    visible = set(product_list(ProductFilters()).values_list("pk", flat=True))
    assert visible == {blocked.pk, other.pk}
    assert product_get(blocked.pk) is not None


def test_scraped_items_with_no_vendor_are_never_hidden_by_this() -> None:
    """A NULL vendor id must not fall out of the list: in SQL, NOT (NULL IN (...)) is not true."""
    scraped = in_shop(None)
    status_event("suspended", 1)
    assert products_visible().filter(pk=scraped.pk).exists()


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


def test_a_product_published_after_a_commission_change_takes_the_vendors_rate() -> None:
    """The product event carries no rate: the vendor's rate, from vendor.commission_changed, is
    the only one, so one vendor's items can never carry two rates."""
    commission_event(1200, 1)
    product = uuid.uuid4()
    assert published(VENDOR, product, version=1) == "accepted"
    assert CatalogItem.objects.get(pk=product).commission_bps == 1200


def test_a_product_published_for_a_vendor_with_no_rate_on_file_has_none_and_cannot_be_bought() -> (
    None
):
    product = uuid.uuid4()
    published(VENDOR, product, version=1)
    stored = CatalogItem.objects.get(pk=product)
    assert stored.commission_bps is None
    assert is_buyable(stored) is False


# --- the vendor's row is locked by a publish --------------------------------------------------


def test_publishing_for_a_vendor_creates_a_default_row_that_changes_nothing() -> None:
    """A publish locks the vendor's row, creating it first if there is none. A default row
    (approved, no rate, both versions 0) means exactly what no row means: `_blocked_vendors` only
    looks for statuses other than approved (and the partial index on it only holds those), no
    rate means the product waits for one, and the first status or commission event of any
    version is newer than version 0."""
    brand_page()
    product = uuid.uuid4()
    assert published(VENDOR, product, version=1) == "accepted"

    state = VendorState.objects.get(pk=VENDOR)
    assert (state.status, state.status_version) == ("approved", 0)
    assert (state.commission_bps, state.commission_version) == (None, 0)
    assert vendor_ids_blocked({VENDOR}) == set()
    assert product_get(product) is not None
    assert CatalogItem.objects.get(pk=product).commission_bps is None
    assert status_event("suspended", 1) == "accepted"  # versions still start at 1
    assert commission_event(1200, 1) == "accepted"
    assert CatalogItem.objects.get(pk=product).commission_bps == 1200


def test_a_publish_that_is_refused_leaves_no_vendor_row_behind() -> None:
    mine = uuid.uuid4()
    published(VENDOR, mine, version=1)
    with pytest.raises(ApplicationError):  # another vendor's product: refused whole
        published(OTHER_VENDOR, mine, version=2)
    assert not VendorState.objects.filter(pk=OTHER_VENDOR).exists()


def locked_in_order(sql: list[str]) -> list[str]:
    """Which locks a handler took, in the order it took them, from the SQL it ran."""
    found = []
    for statement in sql:
        if "pg_advisory_xact_lock" in statement:
            found.append("product")
        elif 'FROM "catalog_vendorstate"' in statement and "FOR UPDATE" in statement:
            found.append("vendor")
        elif 'FROM "catalog_brandprofile"' in statement and "FOR UPDATE" in statement:
            found.append("profile")
        elif 'FROM "catalog_catalogitem"' in statement and "FOR UPDATE" in statement:
            found.append("item")
        elif (
            statement.startswith('UPDATE "catalog_catalogitem"')
            and '"vendor_id" =' in (statement.split(" WHERE ")[-1])
        ):
            found.append("items updated")  # an UPDATE of all the vendor's products
    return [lock for i, lock in enumerate(found) if lock not in found[:i]]


def run(call: Any) -> list[str]:
    with CaptureQueriesContext(connection) as captured:
        call()
    return locked_in_order([q["sql"] for q in captured])


def test_every_handler_takes_the_locks_in_one_order() -> None:
    """The order is: the product (advisory lock), then the vendor's row, then the brand profile's
    row, then the product rows. A publish takes the product, the vendor and the product's row; a
    commission change or a brand profile event takes the vendor's row first and then updates the
    vendor's products, so a publish must not take a product row before the vendor row (it would
    wait for the change while the change waits for it). Unpublish never takes the vendor's row,
    and the status event takes nothing else, so neither can close a cycle."""
    product = uuid.uuid4()
    published(VENDOR, product, version=1)  # so the rows below exist

    assert run(lambda: published(VENDOR, product, version=2)) == ["product", "vendor", "item"]
    assert run(lambda: published(VENDOR, uuid.uuid4(), version=1)) == [
        "product",
        "vendor",
        "item",
    ]
    assert run(lambda: commission_event(1200, 1)) == ["vendor", "items updated"]
    assert run(lambda: status_event("suspended", 1)) == ["vendor"]
    assert run(lambda: event_receive(brand_published(version=1))) == [
        "vendor",
        "profile",
        "items updated",
    ]
    assert run(lambda: event_receive(brand_unpublished(version=2))) == [
        "vendor",
        "profile",
        "items updated",
    ]
    unpublish = unpublished(version=3, product_id=product)
    assert run(lambda: event_receive(unpublish)) == ["product", "item"]
