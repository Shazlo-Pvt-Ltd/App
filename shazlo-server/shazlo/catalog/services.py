"""Catalog writes: embedding_store (more to come: product_create, stock_set)."""

import logging
import uuid

from django.db import transaction

from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.integrations.modal import MODEL_VERSION, embed_image

logger = logging.getLogger(__name__)


def embedding_store(product_id: uuid.UUID) -> bool:
    """Embed the product's first photo and let the product into the feed. True if stored.

    The slow call to the embedding service happens outside any transaction. Afterwards we lock
    the item and check the world did not move while we waited: if the product was hidden, or
    its photo changed, this result is thrown away (a newer event schedules its own run).
    EmbeddingUnavailable propagates so the Celery task can retry; EmbeddingRejected does too,
    and the task gives up on it.
    """
    item = CatalogItem.objects.filter(pk=product_id, status=CatalogItem.Status.APPROVED).first()
    url = _first_image_url(item)
    if item is None or not url:
        return False
    vector = embed_image(url)
    with transaction.atomic():
        locked = CatalogItem.objects.select_for_update().filter(pk=product_id).first()
        if (
            locked is None
            or locked.status != CatalogItem.Status.APPROVED
            or _first_image_url(locked) != url
        ):
            logger.info("embedding for %s discarded: the product changed meanwhile", product_id)
            return False
        ProductEmbedding.objects.update_or_create(
            product=locked,
            defaults={"embedding": vector, "model_version": MODEL_VERSION, "source_image_url": url},
        )
        locked.feed_eligible = True
        locked.save(update_fields=["feed_eligible", "updated_at"])
    return True


def _first_image_url(item: CatalogItem | None) -> str:
    """The URL of the image with the lowest position, or "" if there is none."""
    if item is None:
        return ""
    urls = [
        (image.get("position", 0), image["url"])
        for image in item.images
        if isinstance(image, dict) and isinstance(image.get("url"), str) and image["url"]
    ]
    return min(urls)[1] if urls else ""
