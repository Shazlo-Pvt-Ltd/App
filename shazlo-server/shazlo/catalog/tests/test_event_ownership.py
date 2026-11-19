"""A product event must not take over what it does not own.

`product.published` carries a product id, a vendor id and variant ids, all chosen by the sender.
Core trusts the sender's signature, not its arithmetic: an event that names another vendor's
product, a scraped item, or a variant another product already holds is refused whole (nothing
stored, not even the inbox row, so a corrected event with the same id can be sent again).
"""

import uuid
from typing import Any

import pytest
from django.db import connection

from shazlo.catalog import events
from shazlo.catalog.events import event_receive
from shazlo.catalog.models import CatalogItem, InboxEvent
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory, variant
from shazlo.catalog.tests.test_events import PRODUCT_ID, VENDOR_ID, envelope, published
from shazlo.core.exceptions import ApplicationError

pytestmark = pytest.mark.django_db

OTHER_VENDOR = uuid.UUID("33333333-3333-3333-3333-333333333333")
OTHER_PRODUCT = uuid.UUID("44444444-4444-4444-4444-444444444444")


def one_variant(variant_id: uuid.UUID | None = None, **changes: Any) -> dict[str, Any]:
    return {
        "variant_id": str(variant_id or uuid.uuid4()),
        "size": "M",
        "color": "Red",
        "price_paise": 100,
        "mrp_paise": 100,
        **changes,
    }


def refused(event: dict[str, Any]) -> list[str]:
    """Send an event that must be refused as invalid; return what it says is wrong."""
    with pytest.raises(ApplicationError) as error:
        event_receive(event)
    assert error.value.extra["code"] == "invalid_event"
    problems: list[str] = error.value.extra["problems"]
    return problems


# --- the product's vendor and source --------------------------------------------------------


def test_a_publish_naming_another_vendor_cannot_take_a_product_over() -> None:
    event_receive(envelope(published()))
    refused(envelope(published(vendor_id=str(OTHER_VENDOR), title="Mine now", version=2)))
    stored = CatalogItem.objects.get(pk=PRODUCT_ID)
    assert (stored.vendor_id, stored.title, stored.version) == (VENDOR_ID, "Block-print kurta", 1)


def test_a_refused_event_is_refused_whole_and_can_be_corrected_and_resent_under_its_id() -> None:
    event_receive(envelope(published()))
    event_id = uuid.uuid4()
    wrong = envelope(published(vendor_id=str(OTHER_VENDOR), version=2), event_id=event_id)
    refused(wrong)
    assert not InboxEvent.objects.filter(pk=event_id).exists()  # nothing half applied
    right = envelope(published(title="Corrected", version=2), event_id=event_id)
    assert event_receive(right) == "accepted"
    assert CatalogItem.objects.get(pk=PRODUCT_ID).title == "Corrected"


def test_an_old_event_from_the_wrong_vendor_is_refused_too_not_waved_through_as_stale() -> None:
    event_receive(envelope(published(version=5)))
    refused(envelope(published(vendor_id=str(OTHER_VENDOR), version=1)))


@pytest.mark.parametrize("event_type", ["product.published", "product.updated"])
def test_a_scraped_item_cannot_be_turned_into_a_vendor_item(event_type: str) -> None:
    scraped = CatalogItemFactory.create(title="Scraped kurta", min_price_paise=500)
    scraped_variants = list(scraped.variants)
    refused(envelope(published(product_id=str(scraped.pk), version=2), event_type))
    scraped.refresh_from_db()
    assert (scraped.source, scraped.vendor_id, scraped.title) == ("scraped", None, "Scraped kurta")
    assert (scraped.min_price_paise, scraped.variants) == (500, scraped_variants)


def test_an_unpublish_cannot_hide_a_scraped_item() -> None:
    scraped = CatalogItemFactory.create(feed_eligible=True)
    unpublish = envelope(
        {"product_id": str(scraped.pk), "reason": "archived", "version": scraped.version + 1},
        "product.unpublished",
    )
    refused(unpublish)
    scraped.refresh_from_db()
    assert (scraped.status, scraped.feed_eligible) == ("approved", True)
    assert not InboxEvent.objects.exists()


# --- variants -------------------------------------------------------------------------------


def test_a_variant_id_another_product_already_holds_is_refused() -> None:
    event_receive(envelope(published()))  # holds variant UUID(int=1)
    clash = published(
        product_id=str(OTHER_PRODUCT),
        vendor_id=str(OTHER_VENDOR),
        variants=[one_variant(uuid.UUID(int=1), price_paise=100, mrp_paise=100)],
    )
    problems = refused(envelope(clash))
    assert any(str(uuid.UUID(int=1)) in problem for problem in problems), problems
    assert not CatalogItem.objects.filter(pk=OTHER_PRODUCT).exists()
    assert InboxEvent.objects.count() == 1


def test_a_hidden_product_still_holds_its_variants() -> None:
    held = variant()
    VendorCatalogItemFactory.create(status="hidden", variants=[held])
    clash = published(product_id=str(OTHER_PRODUCT), variants=[one_variant(uuid.UUID(held["id"]))])
    refused(envelope(clash))


def test_a_variant_that_is_inactive_is_not_stored_so_it_claims_nothing() -> None:
    event_receive(envelope(published()))
    inactive = one_variant(uuid.UUID(int=1), is_active=False)
    assert event_receive(
        envelope(published(product_id=str(OTHER_PRODUCT), variants=[inactive]))
    ) == ("accepted")


def test_a_product_may_keep_republishing_its_own_variants() -> None:
    event_receive(envelope(published()))
    assert event_receive(envelope(published(title="Again", version=2))) == "accepted"
    assert [v["id"] for v in CatalogItem.objects.get(pk=PRODUCT_ID).variants] == [
        str(uuid.UUID(int=1))
    ]


def test_the_same_variant_id_twice_in_one_payload_is_refused() -> None:
    twice = uuid.uuid4()
    problems = refused(
        envelope(published(variants=[one_variant(twice), one_variant(twice, size="L")]))
    )
    assert any(str(twice) in problem for problem in problems), problems
    assert not CatalogItem.objects.exists()


def test_the_same_variant_id_twice_is_refused_even_if_one_of_them_is_inactive() -> None:
    twice = uuid.uuid4()
    refused(envelope(published(variants=[one_variant(twice), one_variant(twice, is_active=False)])))


def test_the_ownership_lookup_uses_the_variants_index() -> None:
    """One containment query per event, not a scan of the whole catalog. The table is tiny here,
    so the planner is told not to prefer a scan; what matters is that the query is one the index
    can answer."""
    ids = [uuid.uuid4() for _ in range(200)]
    with connection.cursor() as cursor:
        cursor.execute("SET LOCAL enable_seqscan = off")
    plan = events._held_by_other_products(OTHER_PRODUCT, {str(i) for i in ids}).explain()
    assert "catalog_item_variants_gin" in plan, plan
