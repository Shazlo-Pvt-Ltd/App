"""Celery: embed_product, and embed_missing_products (the sweep under it).

More to come: drain_vector_outbox, reconcile_index.
"""

import logging
import uuid
from typing import Any

from celery import Task, shared_task

from shazlo.catalog.services import (
    embedding_failure_record,
    embedding_job_started,
    embedding_store,
    embeddings_requeue,
)
from shazlo.integrations.modal import TIMEOUT_SECONDS, EmbeddingRejected, EmbeddingUnavailable

logger = logging.getLogger(__name__)


class _EmbedTask(Task):  # type: ignore[misc]
    def on_failure(
        self,
        exc: Exception,
        task_id: str,
        args: tuple[Any, ...],
        kwargs: dict[str, Any],
        einfo: Any,
    ) -> None:
        """Runs once the job has failed for good: the retries are used up, or something no retry
        was meant for went wrong. Note it either way, so the sweep holds off for a day instead of
        starting the same failing job every few minutes."""
        if isinstance(exc, EmbeddingUnavailable):
            logger.error("embedding service stayed unavailable for product %s", args[0])
        else:
            logger.error("embedding failed unexpectedly for product %s", args[0], exc_info=exc)
        try:
            embedding_failure_record(uuid.UUID(args[0]))
        except Exception:  # the database may be what failed; the log line above stays the alert
            logger.exception("could not note the embedding failure for product %s", args[0])


@shared_task(
    base=_EmbedTask,
    bind=True,
    autoretry_for=(EmbeddingUnavailable,),
    retry_backoff=30,  # 30 s, 60 s, 2 min, ... doubling
    retry_backoff_max=3600,
    retry_jitter=True,
    max_retries=8,
    # One try is one call to the service (its own timeout) and two short queries.
    time_limit=int(TIMEOUT_SECONDS * 2.5),
)
def embed_product(self: Task, product_id: str) -> None:
    """Give a published product its embedding. Safe to run twice: it overwrites the same row,
    and skips the service when the stored vector is already of this photo and model."""
    if not self.request.retries:
        # The publish event queues this directly; the mark keeps the sweep from queueing a
        # second job while this one retries.
        embedding_job_started(uuid.UUID(product_id))
    try:
        embedding_store(uuid.UUID(product_id))
    except EmbeddingRejected:
        # Retrying cannot help. The product stays out of the feed; the log line is the alert,
        # and the sweep tries once a day in case the photo was replaced meanwhile.
        logger.error("embedding rejected for product %s", product_id, exc_info=True)
        embedding_failure_record(uuid.UUID(product_id))


@shared_task(time_limit=120)
def embed_missing_products() -> int:
    """Queue an embedding for every approved product that has none (or a stand-in's).

    The publish event queues one itself; this finds what that missed. Runs on a schedule.
    """
    queued = embeddings_requeue(embed_product.delay)
    if queued:
        logger.info("queued %d products for embedding", queued)
    return queued
