"""Celery: closet upkeep (beat runs it; see CELERY_BEAT_SCHEDULE)."""

import logging

from celery import shared_task

from shazlo.closets.services import closets_settle_ownership

logger = logging.getLogger(__name__)


@shared_task(time_limit=300)
def settle_closet_ownership() -> None:
    settled = closets_settle_ownership()
    if settled:
        logger.info("passed on %d closets whose owner's account is gone", settled)
