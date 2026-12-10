"""A variant id never moves between products once it has stock.

A product that stops listing a variant (it republishes without it, or marks it inactive) no longer
"holds" it in the catalog, but the variant's stock row, its reservations and its old orders stay
with the vendor that had it. If another vendor could then publish a product holding that id, a
cart line would be priced by the new vendor while the stock belonged to the old one.

The catalog cannot see stock (orders sits above it), so the events route passes
`event_receive` the orders function `variants_stocked_elsewhere`. These tests go through the
real route and the real function.
"""

import uuid
from typing import Any

import pytest
from django.test import Client

from shazlo.api.tests.internal_support import post_signed
from shazlo.catalog.models import CatalogItem, InboxEvent, VariantStock
from shazlo.catalog.tests.test_events import PRODUCT_ID, VENDOR_ID, envelope, published
from shazlo.orders.models import Inventory
from shazlo.orders.tests.factories import InventoryFactory

URL = "/internal/v1/events"
OTHER_VENDOR = uuid.UUID("33333333-3333-3333-3333-333333333333")
OTHER_PRODUCT = uuid.UUID("44444444-4444-4444-4444-444444444444")
SECOND_PRODUCT = uuid.UUID("55555555-5555-5555-5555-555555555555")

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]


def a_variant(variant_id: uuid.UUID, **changes: Any) -> dict[str, Any]:
    return {
        "variant_id": str(variant_id),
        "size": "M",
        "color": "Red",
        "price_paise": 100,
        "mrp_paise": 100,
        **changes,
    }


def send(client: Client, event_type: str, payload: dict[str, Any]) -> Any:
    """Through the signed route, so what the route hands to event_receive is what is tested."""
    sent = envelope(payload, event_type) | {"producer": "vendor"}
    return post_signed(client, URL, sent)


def stocked_variant(client: Client) -> uuid.UUID:
    """Vendor 1 publishes PRODUCT_ID with a variant, and the variant gets a stock row."""
    variant_id = uuid.uuid4()
    first = send(
        client, "product.published", published(variants=[a_variant(variant_id)], version=1)
    )
    assert first.status_code == 200, first.content
    InventoryFactory.create(
        variant_id=variant_id,
        product=CatalogItem.objects.get(pk=PRODUCT_ID),
        vendor_id=VENDOR_ID,
        on_hand=5,
    )
    return variant_id


def second_vendor_publishes(client: Client, variant_id: uuid.UUID) -> Any:
    payload = published(
        product_id=str(OTHER_PRODUCT),
        vendor_id=str(OTHER_VENDOR),
        variants=[a_variant(variant_id)],
        version=1,
    )
    return send(client, "product.published", payload)


def assert_refused_as_taken(response: Any, variant_id: uuid.UUID) -> None:
    assert response.status_code == 422, response.content
    extra = response.json()["extra"]
    assert extra["code"] == "invalid_event"
    assert extra["problems"] == [f"variants: {variant_id} belongs to another product"]
    assert not CatalogItem.objects.filter(pk=OTHER_PRODUCT).exists()


def test_a_variant_a_product_marked_inactive_cannot_be_claimed_by_another_vendor(
    client: Client,
) -> None:
    variant_id = stocked_variant(client)
    dropped = published(variants=[a_variant(variant_id, is_active=False)], version=2)
    assert send(client, "product.published", dropped).status_code == 200
    assert not CatalogItem.objects.get(pk=PRODUCT_ID).variants  # no longer listed

    assert_refused_as_taken(second_vendor_publishes(client, variant_id), variant_id)
    assert Inventory.objects.get(pk=variant_id).vendor_id == VENDOR_ID


def test_a_variant_a_product_stopped_listing_cannot_be_claimed_by_another_vendor(
    client: Client,
) -> None:
    variant_id = stocked_variant(client)
    assert send(client, "product.published", published(variants=[], version=2)).status_code == 200

    assert_refused_as_taken(second_vendor_publishes(client, variant_id), variant_id)


def test_the_refusal_leaves_no_inbox_row_so_a_corrected_event_can_be_resent(
    client: Client,
) -> None:
    variant_id = stocked_variant(client)
    send(client, "product.published", published(variants=[], version=2))
    rows_before = InboxEvent.objects.count()
    assert_refused_as_taken(second_vendor_publishes(client, variant_id), variant_id)
    assert InboxEvent.objects.count() == rows_before


def test_the_same_product_may_take_a_dropped_variant_back(client: Client) -> None:
    variant_id = stocked_variant(client)
    send(client, "product.published", published(variants=[], version=2))
    again = send(
        client, "product.published", published(variants=[a_variant(variant_id)], version=3)
    )
    assert again.status_code == 200 and again.json() == {"status": "accepted"}
    assert [v["id"] for v in CatalogItem.objects.get(pk=PRODUCT_ID).variants] == [str(variant_id)]


def test_a_variant_id_never_moves_to_another_product_not_even_of_the_same_vendor(
    client: Client,
) -> None:
    """Its stock row, reservations and orders belong to the product that had it. A vendor that
    wants the same garment under a new product gives it a new variant id."""
    variant_id = stocked_variant(client)
    send(client, "product.published", published(variants=[], version=2))
    moved = published(
        product_id=str(SECOND_PRODUCT), variants=[a_variant(variant_id)], version=1
    )  # the same vendor
    response = send(client, "product.published", moved)
    assert response.status_code == 422
    assert response.json()["extra"]["problems"] == [
        f"variants: {variant_id} belongs to another product"
    ]


def test_a_republish_that_drops_a_size_unlists_it_and_one_that_brings_it_back_relists_it(
    client: Client,
) -> None:
    """The catalog's copy of stock (catalog.VariantStock) keeps the stock but follows the listing,
    so the feed stops offering a dropped size and offers it again when it returns."""
    variant_id = stocked_variant(client)
    assert VariantStock.objects.get(pk=variant_id).listed is True
    send(client, "product.published", published(variants=[], version=2))
    assert VariantStock.objects.get(pk=variant_id).listed is False
    send(client, "product.published", published(variants=[a_variant(variant_id)], version=3))
    copy = VariantStock.objects.get(pk=variant_id)
    assert (copy.listed, copy.in_stock) == (True, True)


def test_a_variant_without_stock_is_free_once_its_product_drops_it(client: Client) -> None:
    """No stock row, so nothing is tied to it: only a variant that was counted is held."""
    variant_id = uuid.uuid4()
    send(client, "product.published", published(variants=[a_variant(variant_id)], version=1))
    send(client, "product.published", published(variants=[], version=2))
    response = second_vendor_publishes(client, variant_id)
    assert response.status_code == 200 and response.json() == {"status": "accepted"}
