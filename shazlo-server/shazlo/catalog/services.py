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
    """Embed the product's first photo and let the product into the feed.

    True if the product now has an embedding of its current photo from the current model.
    If it already had one (a second job for the same product, or a product republished with
    the photo it had), the service is not called again.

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
    version = current_model_version()
    up_to_date = ProductEmbedding.objects.filter(
        product_id=product_id, model_version=version, source_image_url=url
    ).exists()
    vector = None if up_to_date else embed_image(url)
    with transaction.atomic():
        locked = CatalogItem.objects.select_for_update().filter(pk=product_id).first()
        if (
            locked is None
            or locked.status != CatalogItem.Status.APPROVED
            or _first_image_url(locked) != url
        ):
            logger.info("embedding for %s discarded: the product changed meanwhile", product_id)
            return False
        if vector is not None:
            ProductEmbedding.objects.update_or_create(
                product=locked,
                defaults={"embedding": vector, "model_version": version, "source_image_url": url},
            )
        elif locked.feed_eligible and locked.embedding_failed_at is None:
            return True  # nothing to change
        locked.feed_eligible = True
        locked.embedding_failed_at = None
        locked.save(update_fields=["feed_eligible", "embedding_failed_at", "updated_at"])
    return True


def embedding_failure_record(product_id: uuid.UUID, when: datetime | None = None) -> None:
    """Note that the job gave up on this product, so the sweep holds off for a day."""
    CatalogItem.objects.filter(pk=product_id).update(embedding_failed_at=when or timezone.now())


def embedding_job_started(product_id: uuid.UUID, when: datetime | None = None) -> None:
    """Note that a job for this product is queued or running, so the sweep does not start another
    one while it retries (see EMBEDDING_JOB_WINDOW). Leaves updated_at alone."""
    CatalogItem.objects.filter(pk=product_id).update(embedding_queued_at=when or timezone.now())


def embeddings_requeue(
    enqueue: Callable[[str], object],
    limit: int = SWEEP_BATCH,
    now: datetime | None = None,
    *,
    mark_queued: bool = True,
) -> int:
    """Hand every product that needs an embedding to `enqueue`, up to `limit`. Returns how many.

    This is the safety net under the publish event: a queued task can be lost (a worker dies, the
    broker is wiped), and a product with no embedding never reaches the feed. The sweep finds
    those, and also the ones whose vector came from the stand-in or an older model. A product
    with no usable photo is marked as failed instead of queued, so it is not found again at once.
    What was handed over is marked as queued (unless `mark_queued` is off: `enqueue` did the work
    right here and nothing is left running), so the next runs leave it to its job.
    """
    now = now or timezone.now()
    handed: list[uuid.UUID] = []
    try:
        for item in embedding_candidates(now, limit):
            if not _first_image_url(item):
                embedding_failure_record(item.pk, now)
                continue
            enqueue(str(item.pk))
            handed.append(item.pk)
    finally:
        # Also when enqueue fails part way (the broker is down): what did go out is marked.
        if mark_queued and handed:
            CatalogItem.objects.filter(pk__in=handed).update(embedding_queued_at=now)
    return len(handed)


def _first_image_url(item: CatalogItem | None) -> str:
    """The URL of the product's first photo, or "" if there is none.

    The same photo the API shows first (`images_of` in catalog/graphql.py): the lowest
    position, a missing or non-whole-number position counting as the image's place in the list,
    and the earlier entry winning a tie. Never raises, whatever shape the JSON has.
    """
    if item is None or not isinstance(item.images, list):
        return ""
    first: tuple[int, str] | None = None
    for index, image in enumerate(item.images):
        if not isinstance(image, dict) or not isinstance(image.get("url"), str) or not image["url"]:
            continue
        number = image.get("position")
        position = number if isinstance(number, int) else index
        if first is None or position < first[0]:
            first = (position, image["url"])
    return first[1] if first else ""
