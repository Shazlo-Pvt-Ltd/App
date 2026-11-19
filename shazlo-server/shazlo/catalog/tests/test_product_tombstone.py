"""An unpublish that arrives before its publish must not be forgotten.

The vendor-admin service retries with backoff, so events about one product can arrive in any
order. `product.unpublished` v4 for a product Core has not seen used to be acknowledged and
stored nowhere but the inbox, so the older `product.published` v3 that arrived afterwards put
the product on sale. Core now keeps the fact (a `ProductTombstone`) and treats it like the
version of a hidden product.
"""

import uuid

import pytest

from shazlo.catalog.events import event_receive
from shazlo.catalog.models import CatalogItem, InboxEvent, ProductTombstone
from shazlo.catalog.tests.test_events import PRODUCT_ID, envelope, published, unpublished

pytestmark = pytest.mark.django_db


def tombstone_version() -> int | None:
    return ProductTombstone.objects.filter(pk=PRODUCT_ID).values_list("version", flat=True).first()


def on_sale() -> bool:
    return CatalogItem.objects.filter(pk=PRODUCT_ID, status="approved").exists()


def test_an_unpublish_for_a_product_we_never_saw_is_remembered_and_shows_nowhere() -> None:
    assert event_receive(unpublished(version=4)) == "accepted"
    assert tombstone_version() == 4
    assert CatalogItem.objects.count() == 0  # the fact lives outside the catalog


def test_an_older_publish_after_that_unpublish_is_stale_and_the_product_stays_off() -> None:
    event_receive(unpublished(version=4))
    assert event_receive(envelope(published(version=3))) == "stale"
    assert not CatalogItem.objects.exists()
    assert InboxEvent.objects.filter(outcome="stale").count() == 1


def test_a_publish_at_the_same_version_is_stale_too() -> None:
    event_receive(unpublished(version=4))
    assert event_receive(envelope(published(version=4))) == "stale"
    assert not CatalogItem.objects.exists()


def test_the_same_rule_holds_for_product_updated() -> None:
    event_receive(unpublished(version=4))
    assert event_receive(envelope(published(version=2), "product.updated")) == "stale"
    assert not CatalogItem.objects.exists()


def test_a_newer_publish_is_a_real_republish_and_removes_the_tombstone() -> None:
    event_receive(unpublished(version=4))
    event_receive(envelope(published(version=3)))
    assert event_receive(envelope(published(version=5))) == "accepted"
    stored = CatalogItem.objects.get(pk=PRODUCT_ID)
    assert (stored.status, stored.version) == ("approved", 5)
    assert tombstone_version() is None


def test_a_later_unpublish_replaces_the_tombstone_and_an_older_one_does_not() -> None:
    event_receive(unpublished(version=4))
    assert event_receive(unpublished(version=6)) == "accepted"
    assert tombstone_version() == 6
    assert event_receive(unpublished(version=5)) == "stale"
    assert tombstone_version() == 6
    assert event_receive(envelope(published(version=6))) == "stale"  # the newer fact wins
    assert not CatalogItem.objects.exists()
    assert event_receive(envelope(published(version=7))) == "accepted"


def test_the_same_unpublish_delivered_twice_changes_nothing_the_second_time() -> None:
    event = unpublished(version=4)
    assert event_receive(event) == "accepted"
    assert event_receive(event) == "duplicate"
    assert (tombstone_version(), ProductTombstone.objects.count()) == (4, 1)


def test_an_older_publish_after_an_unpublish_of_a_product_we_hold_stays_hidden() -> None:
    """The row already exists: the existing version rule covers it (guarding against a regression
    when the tombstone is added)."""
    event_receive(envelope(published(version=2)))
    event_receive(unpublished(version=4))
    assert event_receive(envelope(published(version=3))) == "stale"
    stored = CatalogItem.objects.get(pk=PRODUCT_ID)
    assert (stored.status, stored.feed_eligible, stored.version) == ("hidden", False, 4)
    assert tombstone_version() is None  # a product we hold needs no tombstone


def test_another_products_tombstone_does_not_hold_this_one_back() -> None:
    other = envelope(
        {"product_id": str(uuid.uuid4()), "reason": "archived", "version": 9},
        "product.unpublished",
    )
    event_receive(other)
    assert event_receive(envelope(published(version=1))) == "accepted"
    assert on_sale()


def test_a_refused_unpublish_leaves_no_tombstone() -> None:
    from shazlo.core.exceptions import ApplicationError

    bad = unpublished(version=4)
    bad["payload"]["reason"] = "because"
    with pytest.raises(ApplicationError):
        event_receive(bad)
    assert not ProductTombstone.objects.exists()
    assert not InboxEvent.objects.exists()
