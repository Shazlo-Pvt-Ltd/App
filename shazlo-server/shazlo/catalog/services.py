"""Catalog writes: embedding_store, embedding_failure_record, embeddings_requeue, and the
stock read model (variant_stock_record, variant_stock_relist)."""

import logging
import uuid
from collections.abc import Callable
from datetime import datetime

from django.db import transaction
from django.utils import timezone

from shazlo.catalog.models import CatalogItem, ProductEmbedding, ProductRating, VariantStock
from shazlo.catalog.selectors import embedding_candidates, no_job_running
from shazlo.integrations.modal import current_model_version, embed_image

logger = logging.getLogger(__name__)

SWEEP_BATCH = 100  # most products one sweep run queues; the next run takes the rest
# Products worth an embedding: shown ones, and ones about to be shown once their brand profile
# arrives (so they reach the feed at once). A hidden product is not embedded.
EMBEDDABLE = (CatalogItem.Status.APPROVED, CatalogItem.Status.AWAITING_PROFILE)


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
    item = CatalogItem.objects.filter(pk=product_id, status__in=EMBEDDABLE).first()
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
        if locked is None or locked.status not in EMBEDDABLE or _first_image_url(locked) != url:
            logger.info("embedding for %s discarded: the product changed meanwhile", product_id)
            return False
        shown = locked.status == CatalogItem.Status.APPROVED
        if vector is not None:
            ProductEmbedding.objects.update_or_create(
                product=locked,
                defaults={"embedding": vector, "model_version": version, "source_image_url": url},
            )
        elif locked.feed_eligible == shown and locked.embedding_failed_at is None:
            return True  # nothing to change
        # A product waiting for its brand profile keeps its vector but stays out of the feed; the
        # profile's arrival lets it in (catalog/events.py, _handle_brand_published).
        locked.feed_eligible = shown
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
    queue_jobs: bool = True,
) -> int:
    """Hand every product that needs an embedding to `enqueue`, up to `limit`. Returns how many.

    This is the safety net under the publish event: a queued task can be lost (a worker dies, the
    broker is wiped), and a product with no embedding never reaches the feed. The sweep finds
    those, and also the ones whose vector came from the stand-in or an older model. A product
    with no usable photo is marked as failed instead of queued, so it is not found again at once.

    With `queue_jobs` (the sweep), each product is claimed before it is handed over: marked as
    queued, but only if no job is running for it, in one conditional update. A second sweep run
    at the same moment then cannot queue it again, and the next runs leave it to its job. If
    `enqueue` fails (the broker is down) the claim is taken back. Without it (`enqueue` does the
    work right here, `embed_missing --inline`), products with a job queued are included too, since
    that job may be stuck in a queue no worker reads, and nothing is marked.
    """
    now = now or timezone.now()
    handed = 0
    for item in embedding_candidates(now, limit, include_queued=not queue_jobs):
        if not _first_image_url(item):
            embedding_failure_record(item.pk, now)
            continue
        if queue_jobs:
            mine = CatalogItem.objects.filter(no_job_running(now), pk=item.pk)
            if not mine.update(embedding_queued_at=now):
                continue  # another run claimed it after we looked
        try:
            enqueue(str(item.pk))
        except Exception:
            if queue_jobs:
                CatalogItem.objects.filter(pk=item.pk, embedding_queued_at=now).update(
                    embedding_queued_at=None
                )
            raise
        handed += 1
    return handed


def variant_stock_record(product_id: uuid.UUID, variant_id: uuid.UUID, *, in_stock: bool) -> None:
    """Note that a vendor variant has just become buyable, or sold out.

    Called by the stock writes in orders/inventory.py, inside their transaction and while they
    hold the variant's stock row, so this copy commits or rolls back with the stock itself.
    One upsert on the primary key; `listed` is the catalog's to set and is left as it is.
    """
    VariantStock.objects.update_or_create(
        variant_id=variant_id,
        defaults={"in_stock": in_stock},
        create_defaults={"product_id": product_id, "in_stock": in_stock},
    )


def variant_stock_relist(product: CatalogItem) -> None:
    """After a publish: mark which of the product's counted variants it still offers.

    The rows are locked in ascending variant order, the order the stock writes take them in,
    before they are changed, so a publish and a checkout touching the same variants queue instead
    of waiting on each other. The caller holds the product's row.
    """
    listed = {
        uuid.UUID(raw["id"])
        for raw in product.variants
        if isinstance(raw, dict) and isinstance(raw.get("id"), str)
    }
    rows = list(
        VariantStock.objects.select_for_update().filter(product=product).order_by("variant_id")
    )
    changed = [row for row in rows if row.listed != (row.variant_id in listed)]
    now = timezone.now()
    for row in changed:
        row.listed, row.updated_at = row.variant_id in listed, now
    VariantStock.objects.bulk_update(changed, ["listed", "updated_at"])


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


def product_rating_change(
    product_id: uuid.UUID, *, added: int | None = None, removed: int | None = None
) -> None:
    """A review has entered (`added`, its stars) or left (`removed`) the approved ones.

    Called by shazlo.reviews inside the transaction that changes the review, while it holds the
    review's row, so this copy commits or rolls back with it. The product's row here is locked
    after the review's: the one order every review change takes.
    """
    row, _ = ProductRating.objects.select_for_update().get_or_create(product_id=product_id)
    if added is not None:
        row.rating_sum += added
        row.rating_count += 1
    if removed is not None:
        row.rating_sum -= removed
        row.rating_count -= 1
    row.save(update_fields=["rating_sum", "rating_count", "updated_at"])
