"""Celery: the order timers (beat runs them; see CELERY_BEAT_SCHEDULE).

The rules are in timers.py. Each task is safe to run twice and handles a bounded batch, so a
backlog is worked off over several runs.
"""

import logging
import uuid

from celery import shared_task
from django.core.cache import cache

from shazlo.integrations.fcm import FcmUnavailable
from shazlo.integrations.razorpay import RazorpayUnavailable
from shazlo.orders import attempts, erasure, notifications, online, publisher, timers
from shazlo.orders.notifications import Kind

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


UNPAID_TIMER_LOCK = "lock:cancel-unpaid-online-orders"


@shared_task(time_limit=300)
def cancel_unpaid_online_orders() -> None:
    # Beat sends this every minute, but one run may ask Razorpay for up to 200 s. Overlapping
    # runs would ask about the same orders again and fill the worker; the second one skips.
    # (A lock lost to cache eviction only allows an overlap, which is safe: timers are idempotent.)
    if not cache.add(UNPAID_TIMER_LOCK, 1, timeout=300):
        logger.info("the unpaid-online timer is still running; skipping this run")
        return
    try:
        cancelled = timers.cancel_unpaid_online()
    finally:
        cache.delete(UNPAID_TIMER_LOCK)
    if cancelled:
        logger.info("cancelled %d unpaid online orders", cancelled)


@shared_task(time_limit=300)
def release_orphan_reservations() -> None:
    timers.release_orphan_reservations()


@shared_task(time_limit=300)
def resend_pending_online_refunds() -> None:
    """Send online refunds that never reached Razorpay (a lost message, a dead worker)."""
    online.resend_pending_refunds()


@shared_task(time_limit=60)
def report_unreconciled_payments() -> None:
    """Log an error for payment webhooks that need a person to look at them."""
    online.report_unreconciled_payments()


@shared_task(time_limit=60)
def expire_checkout_attempts() -> None:
    # Expiring first lets a deleted account's open attempt be deleted in the same run.
    expired = attempts.checkout_attempts_expire()
    if expired:
        logger.info("expired %d checkout attempts", expired)
    deleted = attempts.checkout_attempts_purge()
    if deleted:
        logger.info("deleted %d ended checkout attempts", deleted)
    blanked = attempts.checkout_attempts_anonymise()
    if blanked:
        logger.info("blanked the address and note in %d checkout attempts", blanked)


# A round claims for 45 seconds and then finishes the batch it holds (at most 20 calls at the
# internal call timeout), well inside the limit. Runs that overlap are harmless: each event is
# claimed by one of them.
@shared_task(time_limit=180)
def publish_outbox() -> None:
    delivered = publisher.publish_due()
    if delivered:
        logger.info("sent %d outbox events to the vendor-admin service", delivered)


@shared_task(time_limit=120)
def erase_deleted_customers() -> None:
    erased = erasure.deleted_customers_erase()
    if erased:
        logger.info("erased the orders of %d deleted customers", erased)


@shared_task(
    autoretry_for=(RazorpayUnavailable,),
    retry_backoff=30,  # 30 s, 60 s, 2 min, ... doubling
    retry_backoff_max=3600,
    retry_jitter=True,
    max_retries=10,
    time_limit=120,
)
def send_online_refund(refund_id: str) -> None:
    """Send an online refund to Razorpay. Safe to run twice; retries while Razorpay is down."""
    online.online_refund_send(uuid.UUID(refund_id))


@shared_task(time_limit=60)
def notify_order(order_id: str, kind: str) -> None:
    """Tell the customer about an order event: queues one send_push per phone they have."""
    notifications.fan_out(uuid.UUID(order_id), Kind(kind))


@shared_task(
    autoretry_for=(FcmUnavailable,),
    retry_backoff=15,  # 15 s, 30 s, 1 min, ...
    retry_backoff_max=900,
    retry_jitter=True,
    max_retries=6,  # a notification that is hours late is worse than none
    time_limit=60,
)
def send_push(order_id: str, kind: str, device_id: str) -> None:
    """One message to one phone. Retries while FCM is down; each phone retries on its own."""
    notifications.send_to_device(uuid.UUID(order_id), Kind(kind), uuid.UUID(device_id))
