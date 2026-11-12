"""Talks to the REAL embedding service. Skipped unless you say where it is:

    $env:MODAL_LIVE_URL = "https://<the service>"
    uv run pytest shazlo/catalog/tests/test_modal_live.py -q

Every other embedding test uses a fake that copies the service's recorded answers. This is the
one that notices when the real service changes. It makes a few real requests, so it never runs
by default (and so never in CI).
"""

import math
import os
from datetime import timedelta
from typing import Any

import pytest

from shazlo.integrations.modal import (
    EMBEDDING_DIMENSIONS,
    EmbeddingRejected,
    EmbeddingUnavailable,
    embed_image,
)

LIVE_URL = os.environ.get("MODAL_LIVE_URL", "")
PHOTO = "https://picsum.photos/seed/shazlo-live/600/800"

pytestmark = pytest.mark.skipif(not LIVE_URL, reason="set MODAL_LIVE_URL to test the real service")


@pytest.fixture(autouse=True)
def live(settings: Any) -> None:
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = LIVE_URL
    settings.MODAL_TOKEN = os.environ.get("MODAL_LIVE_TOKEN", "")


def test_a_real_photo_gives_a_unit_vector_of_the_right_size_and_the_same_one_every_time() -> None:
    first = embed_image(PHOTO)
    assert len(first) == EMBEDDING_DIMENSIONS
    assert math.isclose(math.sqrt(sum(x * x for x in first)), 1.0, abs_tol=1e-3)
    assert embed_image(PHOTO) == first


def test_a_page_that_is_not_an_image_is_rejected() -> None:
    with pytest.raises(EmbeddingRejected):
        embed_image("https://example.com/")


def test_a_host_that_does_not_exist_is_worth_retrying() -> None:
    with pytest.raises(EmbeddingUnavailable):
        embed_image("https://does-not-exist.invalid/x.jpg")


@pytest.mark.django_db
def test_the_sweep_gets_a_product_into_the_feed_with_a_real_vector() -> None:
    """The whole path: an approved product with no embedding, the sweep, the real service."""
    from django.utils import timezone

    from shazlo.catalog.models import CatalogItem, ProductEmbedding
    from shazlo.catalog.tasks import embed_missing_products
    from shazlo.catalog.tests.factories import CatalogItemFactory

    item = CatalogItemFactory.create(images=[{"url": PHOTO, "position": 0}])
    CatalogItem.objects.filter(pk=item.pk).update(updated_at=timezone.now() - timedelta(hours=1))
    assert embed_missing_products.apply().result == 1  # eager in tests: the job runs at once
    item.refresh_from_db()
    stored = ProductEmbedding.objects.get(product=item)
    assert item.feed_eligible is True
    assert stored.model_version == "clip-v1"
    assert stored.source_image_url == PHOTO
    assert len(stored.embedding) == EMBEDDING_DIMENSIONS
