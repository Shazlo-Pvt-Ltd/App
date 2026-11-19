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


# --- the stock guard ----------------------------------------------------------------------------
#
# A variant that has a stock row under a product belongs to that product for good, even after the
# product stops listing it. The catalog cannot see stock (orders sits above it), so the route hands
# `event_receive` a function that can. These tests use a fake one.


def recording_guard(taken: set[str] | None = None) -> tuple[Any, list[tuple[uuid.UUID, set[str]]]]:
    calls: list[tuple[uuid.UUID, set[str]]] = []

    def guard(product_id: uuid.UUID, variant_ids: set[str]) -> set[str]:
        calls.append((product_id, set(variant_ids)))
        return variant_ids & (taken or set())

    return guard, calls


def test_the_guard_is_asked_about_new_variant_ids_only_and_after_the_claims_lock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    order: list[str] = []
    real_lock = events._lock_variant_claims

    def lock() -> None:
        order.append("lock")
        real_lock()

    monkeypatch.setattr(events, "_lock_variant_claims", lock)
    guard, calls = recording_guard()

    def noting_guard(product_id: uuid.UUID, ids: set[str]) -> set[str]:
        order.append("guard")
        return guard(product_id, ids)

    assert event_receive(envelope(published()), stocked_elsewhere=noting_guard) == "accepted"
    # published() lists variant 1 (active) and variant 2 (inactive, so not stored, not claimed)
    assert calls == [(PRODUCT_ID, {str(uuid.UUID(int=1))})]
    assert order == ["lock", "guard"]


def test_the_guard_is_not_asked_when_no_new_variant_is_claimed() -> None:
    guard, calls = recording_guard()
    event_receive(envelope(published()), stocked_elsewhere=guard)
    calls.clear()
    # the same variants again, a different title: nothing new to claim
    assert event_receive(envelope(published(title="Again", version=2)), stocked_elsewhere=guard)
    # a product with no variants, and one whose only variant is inactive
    no_variants = published(product_id=str(OTHER_PRODUCT), variants=[])
    assert event_receive(envelope(no_variants), stocked_elsewhere=guard) == "accepted"
    inactive_only = published(product_id=str(uuid.uuid4()), variants=[one_variant(is_active=False)])
    assert event_receive(envelope(inactive_only), stocked_elsewhere=guard) == "accepted"
    assert calls == []


def test_a_variant_the_guard_names_refuses_the_whole_event_with_the_same_words() -> None:
    held = uuid.uuid4()
    guard, calls = recording_guard({str(held)})
    other = uuid.uuid4()
    event = envelope(published(variants=[one_variant(held), one_variant(other)]))
    problems = refused_with(event, guard)
    assert problems == [f"variants: {held} belongs to another product"]
    assert calls == [(PRODUCT_ID, {str(held), str(other)})]
    assert not CatalogItem.objects.exists()
    assert not InboxEvent.objects.exists()  # refused whole: a corrected resend is not a duplicate


def test_an_id_both_the_catalog_and_the_guard_object_to_is_named_once() -> None:
    event_receive(envelope(published()))  # the catalog holds variant 1 for PRODUCT_ID
    clash = uuid.UUID(int=1)
    guard, _ = recording_guard({str(clash)})
    event = envelope(
        published(product_id=str(OTHER_PRODUCT), variants=[one_variant(clash)]),
    )
    assert refused_with(event, guard) == [f"variants: {clash} belongs to another product"]


def refused_with(event: dict[str, Any], guard: Any) -> list[str]:
    with pytest.raises(ApplicationError) as error:
        event_receive(event, stocked_elsewhere=guard)
    assert error.value.extra["code"] == "invalid_event"
    problems: list[str] = error.value.extra["problems"]
    return problems


def test_without_a_guard_events_work_as_before() -> None:
    assert event_receive(envelope(published())) == "accepted"
    assert event_receive(envelope(published(title="Again", version=2))) == "accepted"
