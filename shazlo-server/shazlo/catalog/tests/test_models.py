"""The catalog tables: what the database refuses, and that vector search really works."""

from typing import Any

import pytest
from django.db import DataError, IntegrityError, connection, transaction
from pgvector.django import CosineDistance

from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.tests.factories import (
    CatalogItemFactory,
    ProductEmbeddingFactory,
    VendorCatalogItemFactory,
    unit_vector,
)

pytestmark = pytest.mark.django_db


def refused(**changes: Any) -> None:
    """Try to save an item with these fields and expect the database to say no."""
    with pytest.raises(IntegrityError), transaction.atomic():
        CatalogItemFactory.create(**changes)


# --- the table and its rules ----------------------------------------------------------


def test_a_new_item_is_approved_but_not_in_the_feed_until_it_has_an_embedding() -> None:
    item = CatalogItemFactory.create()
    assert item.status == CatalogItem.Status.APPROVED
    assert item.feed_eligible is False
    assert (item.version, item.images, item.variants, item.attributes) == (1, [], [], {})


def test_a_vendor_item_keeps_its_vendor_and_a_scraped_item_needs_none() -> None:
    assert VendorCatalogItemFactory.create().vendor_id is not None
    assert CatalogItemFactory.create().vendor_id is None


def test_the_lowest_price_cannot_be_above_the_highest() -> None:
    refused(min_price_paise=90000, max_price_paise=80000)


def test_commission_cannot_be_more_than_one_hundred_percent() -> None:
    refused(commission_bps=10001)


def test_a_vendor_item_must_say_which_vendor() -> None:
    refused(source=CatalogItem.Source.VENDOR, vendor_id=None)


def test_a_hidden_item_cannot_be_in_the_feed() -> None:
    refused(status=CatalogItem.Status.HIDDEN, feed_eligible=True)


def test_prices_cannot_be_negative() -> None:
    refused(min_price_paise=-1)


# --- the vector extension, the embedding table and the index --------------------------


def test_the_vector_extension_is_installed_by_the_migration() -> None:
    with connection.cursor() as cursor:
        cursor.execute("select count(*) from pg_extension where extname = 'vector'")
        assert cursor.fetchone() == (1,)


def test_the_embedding_index_is_hnsw_on_cosine_distance() -> None:
    with connection.cursor() as cursor:
        cursor.execute("select indexdef from pg_indexes where indexname = 'product_embedding_hnsw'")
        row = cursor.fetchone()
    assert row is not None
    assert "USING hnsw" in row[0]
    assert "vector_cosine_ops" in row[0]


def test_the_feed_index_only_covers_items_that_can_reach_the_feed() -> None:
    with connection.cursor() as cursor:
        cursor.execute("select indexdef from pg_indexes where indexname = 'catalog_item_feed_idx'")
        row = cursor.fetchone()
    assert row is not None
    assert "feed_eligible" in row[0].split("WHERE")[1]


def test_an_embedding_must_have_exactly_512_numbers() -> None:
    item = CatalogItemFactory.create()
    with pytest.raises((DataError, ValueError)), transaction.atomic():
        ProductEmbedding.objects.create(
            product=item, model_version="clip-v1", embedding=[0.1, 0.2, 0.3], source_image_url="x"
        )


def test_a_product_has_at_most_one_embedding() -> None:
    embedding = ProductEmbeddingFactory.create()
    with pytest.raises(IntegrityError), transaction.atomic():
        ProductEmbeddingFactory.create(product=embedding.product)


def test_deleting_a_product_deletes_its_embedding() -> None:
    embedding = ProductEmbeddingFactory.create()
    embedding.product.delete()
    assert ProductEmbedding.objects.count() == 0


def test_the_nearest_product_by_cosine_distance_comes_first() -> None:
    near = ProductEmbeddingFactory.create(embedding=unit_vector(1))
    far = ProductEmbeddingFactory.create(embedding=unit_vector(2))
    halfway = [0.0, 0.7, 0.7] + [0.0] * 509  # leans towards the query, but also elsewhere
    mixed = ProductEmbeddingFactory.create(embedding=halfway)
    query = unit_vector(1)
    ranked = list(
        ProductEmbedding.objects.annotate(distance=CosineDistance("embedding", query)).order_by(
            "distance"
        )
    )
    assert [e.pk for e in ranked] == [near.pk, mixed.pk, far.pk]
    assert ranked[0].distance == pytest.approx(0.0)
    assert ranked[1].distance == pytest.approx(1 - 0.7 / (2 * 0.7**2) ** 0.5)  # about 0.29
    assert ranked[-1].distance == pytest.approx(1.0)  # perpendicular
