"""Celery: the feed's part of account deletion (beat runs it; see CELERY_BEAT_SCHEDULE)."""

import logging

from celery import shared_task

from shazlo.feed.services import deleted_accounts_forget

logger = logging.getLogger(__name__)


@shared_task(time_limit=300)
def forget_deleted_accounts() -> None:
    forgotten = deleted_accounts_forget()
    if forgotten:
        logger.info("removed %d swipes and taste rows of deleted accounts", forgotten)
