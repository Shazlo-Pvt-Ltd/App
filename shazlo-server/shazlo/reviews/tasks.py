"""Celery: the review photo sweep (beat runs it every hour; see CELERY_BEAT_SCHEDULE)."""

import logging

from celery import shared_task

from shazlo.reviews.photos import review_photos_sweep

logger = logging.getLogger(__name__)


# A run deletes at most SWEEP_BATCH files, one call to R2 each; a backlog takes several runs.
@shared_task(time_limit=600)
def sweep_review_photos() -> None:
    deleted = review_photos_sweep()
    if deleted:
        logger.info("deleted %d review photos no review needs", deleted)
