"""Celery: embed_product (more to come: drain_vector_outbox, reconcile_index)."""

import logging
import uuid

from celery import shared_task

from shazlo.catalog.services import embedding_store
from shazlo.integrations.modal import EmbeddingRejected, EmbeddingUnavailable

logger = logging.getLogger(__name__)


@shared_task(
    autoretry_for=(EmbeddingUnavailable,),
    retry_backoff=30,  # 30 s, 60 s, 2 min, ... doubling
    retry_backoff_max=3600,
    retry_jitter=True,
    max_retries=8,
)
def embed_product(product_id: str) -> None:
    """Give a published product its embedding. Safe to run twice: it overwrites the same row."""
    try:
        embedding_store(uuid.UUID(product_id))
    except EmbeddingRejected:
        # Retrying cannot help. The product stays out of the feed; the log line is the alert.
        logger.error("embedding rejected for product %s", product_id, exc_info=True)
