"""Celery: sweep_firebase_deletions (beat, every ten minutes)."""

import logging

from celery import shared_task

from shazlo.auth.deletion import sweep_pending_deletions

logger = logging.getLogger(__name__)


@shared_task(time_limit=300)
def sweep_firebase_deletions() -> None:
    """Finish the Firebase side of account deletions that did not complete when the person
    deleted their account. Safe to run twice: a finished deletion is simply skipped."""
    finished, still_pending = sweep_pending_deletions()
    if finished or still_pending:
        logger.info(
            "firebase deletion sweep: %d finished, %d still pending", finished, still_pending
        )
