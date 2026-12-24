"""Celery: housekeeping for the api app."""

import logging
from datetime import timedelta

from celery import shared_task
from django.utils import timezone

from shazlo.api.guests import guests_purge
from shazlo.api.models import IdempotencyKey

logger = logging.getLogger(__name__)

# How long a command's answer is kept for a repeat to find. The vendor-admin service retries for
# a few hours at most (1 minute up to 12 hours between tries), so a week is generous.
IDEMPOTENCY_KEY_LIFETIME = timedelta(days=7)


@shared_task(time_limit=300)
def purge_old_idempotency_keys() -> int:
    """Forget answers older than a week. Safe to run twice."""
    deleted, _ = IdempotencyKey.objects.filter(
        created_at__lt=timezone.now() - IDEMPOTENCY_KEY_LIFETIME
    ).delete()
    if deleted:
        logger.info("forgot %d old idempotency keys", deleted)
    return deleted


@shared_task(time_limit=300)
def purge_old_guests() -> None:
    """Delete guests nobody has used for 60 days. Safe to run twice."""
    deleted = guests_purge()
    if deleted:
        logger.info("deleted %d guests nobody has used for 60 days", deleted)
