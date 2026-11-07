"""Celery: the order timers (beat runs them; see CELERY_BEAT_SCHEDULE).

The rules are in timers.py. Each task is safe to run twice and handles a bounded batch, so a
backlog is worked off over several runs.
"""

import logging

from celery import shared_task

from shazlo.orders import timers

logger = logging.getLogger(__name__)


@shared_task(time_limit=300)
def send_confirmation_reminders() -> None:
    sent = timers.send_confirmation_reminders()
    if sent:
        logger.info("sent %d vendor confirmation reminders", sent)


@shared_task(time_limit=300)
def cancel_unconfirmed_orders() -> None:
    cancelled = timers.cancel_unconfirmed()
    if cancelled:
        logger.info("cancelled %d orders the vendor never confirmed", cancelled)


@shared_task(time_limit=300)
def cancel_unpaid_online_orders() -> None:
    cancelled = timers.cancel_unpaid_online()
    if cancelled:
        logger.info("cancelled %d unpaid online orders", cancelled)


@shared_task(time_limit=300)
def release_orphan_reservations() -> None:
    timers.release_orphan_reservations()
