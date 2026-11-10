"""Catalog writes: embedding_store, embedding_failure_record and embeddings_requeue (more to
come: product_create, stock_set)."""

import logging
import uuid
from collections.abc import Callable
from datetime import datetime

from django.db import transaction
from django.utils import timezone

from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.selectors import embedding_candidates
from shazlo.integrations.modal import current_model_version, embed_image

logger = logging.getLogger(__name__)

SWEEP_BATCH = 100  # most products one sweep run queues; the next run takes the rest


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
            defaults={
                "embedding": vector,
                "model_version": current_model_version(),
                "source_image_url": url,
            },
        )
        locked.feed_eligible = True
        locked.embedding_failed_at = None
        locked.save(update_fields=["feed_eligible", "embedding_failed_at", "updated_at"])
    return True


def embedding_failure_record(product_id: uuid.UUID, when: datetime | None = None) -> None:
    """Note that the job gave up on this product, so the sweep holds off for a day."""
    CatalogItem.objects.filter(pk=product_id).update(embedding_failed_at=when or timezone.now())


def embeddings_requeue(
    enqueue: Callable[[str], object], limit: int = SWEEP_BATCH, now: datetime | None = None
) -> int:
    """Hand every product that needs an embedding to `enqueue`, up to `limit`. Returns how many.

    This is the safety net under the publish event: a queued task can be lost (a worker dies, the
    broker is wiped), and a product with no embedding never reaches the feed. The sweep finds
    those, and also the ones whose vector came from the stand-in or an older model. A product
    with no usable photo is marked as failed instead of queued, so it is not found again at once.
    """
    now = now or timezone.now()
    queued = 0
    for item in embedding_candidates(now, limit):
        if not _first_image_url(item):
            embedding_failure_record(item.pk, now)
            continue
        enqueue(str(item.pk))
        queued += 1
    return queued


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
