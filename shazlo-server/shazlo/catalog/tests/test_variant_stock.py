"""What the catalog does with its copy of stock (catalog.VariantStock): which products the feed
may show, which sizes a product offers after a republish, and `Variant.inStock`."""

import uuid
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from conftest import GraphQL
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem, VariantStock
from shazlo.catalog.selectors import product_list, variants_in_stock
from shazlo.catalog.services import variant_stock_record, variant_stock_relist
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory, variant

pytestmark = pytest.mark.django_db


def vendor_item(*sizes: str) -> tuple[CatalogItem, list[uuid.UUID]]:
    variants = [variant(size=size) for size in sizes or ("M",)]
    item = VendorCatalogItemFactory.create(variants=variants, feed_eligible=True)
    return item, [uuid.UUID(v["id"]) for v in variants]


def in_feed(item: CatalogItem) -> bool:
    return product_list().filter(pk=item.pk).exists()


# --- the feed -------------------------------------------------------------------------


def test_a_vendor_item_nobody_has_counted_stays_out_of_the_feed() -> None:
    item, _ = vendor_item()
    assert not in_feed(item)


def test_a_vendor_item_with_a_size_in_stock_is_in_the_feed() -> None:
    item, (small, medium) = vendor_item("S", "M")
    variant_stock_record(item.pk, small, in_stock=False)
    variant_stock_record(item.pk, medium, in_stock=True)
    assert in_feed(item)


def test_a_vendor_item_with_every_size_sold_out_leaves_the_feed() -> None:
    item, (only,) = vendor_item()
    variant_stock_record(item.pk, only, in_stock=True)
    variant_stock_record(item.pk, only, in_stock=False)
    assert not in_feed(item)


def test_a_scraped_item_is_in_the_feed_without_any_stock() -> None:
    """The shopper buys it on the brand's own site, so Core's stock does not apply."""
    scraped = CatalogItemFactory.create(feed_eligible=True)
    assert in_feed(scraped)


def test_a_size_the_product_no_longer_offers_does_not_keep_it_in_the_feed() -> None:
    item, (dropped, kept) = vendor_item("S", "M")
    variant_stock_record(item.pk, dropped, in_stock=True)
    variant_stock_record(item.pk, kept, in_stock=False)
    item.variants = [v for v in item.variants if v["id"] != str(dropped)]
    item.save()
    variant_stock_relist(item)
    assert not in_feed(item)


# --- republishing ---------------------------------------------------------------------


def test_relisting_marks_dropped_sizes_and_brings_back_a_size_that_returns() -> None:
    item, (small, medium) = vendor_item("S", "M")
    for variant_id in (small, medium):
        variant_stock_record(item.pk, variant_id, in_stock=True)
    every_variant = list(item.variants)

    item.variants = [v for v in every_variant if v["id"] != str(small)]
    variant_stock_relist(item)
    listed = dict(VariantStock.objects.values_list("variant_id", "listed"))
    assert listed == {small: False, medium: True}

    item.variants = every_variant
    variant_stock_relist(item)
    assert VariantStock.objects.get(pk=small).listed is True
    assert VariantStock.objects.get(pk=small).in_stock is True  # its stock was never lost


def test_recording_stock_never_changes_whether_a_size_is_listed() -> None:
    item, (only,) = vendor_item()
    variant_stock_record(item.pk, only, in_stock=True)
    VariantStock.objects.filter(pk=only).update(listed=False)
    variant_stock_record(item.pk, only, in_stock=False)
    assert VariantStock.objects.get(pk=only).listed is False


def test_variants_in_stock_names_only_the_buyable_ones() -> None:
    item, (small, medium) = vendor_item("S", "M")
    variant_stock_record(item.pk, small, in_stock=True)
    variant_stock_record(item.pk, medium, in_stock=False)
    assert variants_in_stock([small, medium, uuid.uuid4()]) == {small}
    assert variants_in_stock([]) == set()


# --- Variant.inStock --------------------------------------------------------------------

SIZES = "query ($id: UUID!) { product(id: $id) { variants { size inStock } } }"


def sizes_of(graphql: GraphQL, firebase: FirebaseKit, product_id: object) -> Any:
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    return graphql(SIZES, {"id": str(product_id)}, token=token)["data"]["product"]["variants"]


@pytest.mark.usefixtures("firebase")
def test_each_size_says_whether_it_can_be_bought(graphql: GraphQL, firebase: FirebaseKit) -> None:
    item, (small, medium, large) = vendor_item("S", "M", "L")
    variant_stock_record(item.pk, small, in_stock=True)
    variant_stock_record(item.pk, medium, in_stock=False)  # large: never counted
    assert sizes_of(graphql, firebase, item.pk) == [
        {"size": "S", "inStock": True},
        {"size": "M", "inStock": False},
        {"size": "L", "inStock": False},
    ]


@pytest.mark.usefixtures("firebase")
def test_a_scraped_item_has_no_stock_answer(graphql: GraphQL, firebase: FirebaseKit) -> None:
    scraped = CatalogItemFactory.create(variants=[variant(size="M")])
    assert sizes_of(graphql, firebase, scraped.pk) == [{"size": "M", "inStock": None}]


@pytest.mark.usefixtures("firebase")
def test_every_size_of_a_product_is_looked_up_in_one_query(
    graphql: GraphQL, firebase: FirebaseKit
) -> None:
    item, variant_ids = vendor_item("XS", "S", "M", "L", "XL")
    for variant_id in variant_ids:
        variant_stock_record(item.pk, variant_id, in_stock=True)
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    with CaptureQueriesContext(connection) as queries:
        graphql(SIZES, {"id": str(item.pk)}, token=token)
    stock_reads = [q for q in queries if "catalog_variantstock" in q["sql"]]
    assert len(stock_reads) == 1
