"""The clock-driven rules for orders. Celery beat calls these (shazlo/orders/tasks.py).

    reminder         a placed order the vendor has not confirmed after ORDER_CONFIRM_REMINDER_HOURS
                     gets one reminder (an outbox fact; vendor-admin emails the vendor)
    auto-cancel      still not confirmed after ORDER_AUTO_CANCEL_HOURS: cancelled, stock freed
                     (an online order not yet paid belongs to the next rule only)
    unpaid online    an online order unpaid after ONLINE_PAYMENT_TIMEOUT_MINUTES: cancelled
    orphan sweep     held stock of a cancelled order (cannot happen; this proves it stays so)

Each function takes `now` so tests can set the clock, handles a bounded batch, and treats every
order on its own: lock, look again, act. An order the vendor confirmed a moment ago is found
confirmed under the lock, and left alone. Running a function twice does nothing the second time,
so a job that overlaps itself, or runs after a restart, is harmless.
"""

import logging
import time
import uuid
from datetime import datetime, timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import F, Q
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.integrations.razorpay import RazorpayRejected, RazorpayUnavailable
from shazlo.orders.inventory import stock_release
from shazlo.orders.models import Order, StockReservation
from shazlo.orders.online import late_capture_found
from shazlo.orders.outbox import outbox_add
from shazlo.orders.states import Actor, OrderStatus, PaymentMethod, PaymentStatus
from shazlo.orders.transitions import order_cancel_by

logger = logging.getLogger(__name__)

BATCH = 200
ASK_RAZORPAY_BUDGET_SECONDS = 200  # the task's limit is 300 seconds
# An online order whose money has not arrived: its shop cannot confirm it, and only
# `cancel_unpaid_online` ends it.
_AWAITING_PAYMENT = Q(
    payment_method=PaymentMethod.ONLINE.value,
    payment_status__in=[PaymentStatus.PENDING.value, PaymentStatus.FAILED.value],
)


def _older_than(now: datetime, **delta: float) -> datetime:
    return now - timedelta(**delta)


def send_confirmation_reminders(now: datetime | None = None) -> int:
    """One reminder for each order that has waited too long for its vendor. Returns how many."""
    now = now or timezone.now()
    due = (
        Order.objects.filter(
            ~_AWAITING_PAYMENT,
            status=OrderStatus.PLACED.value,
            reminder_sent_at__isnull=True,
            placed_at__lte=_older_than(now, hours=settings.ORDER_CONFIRM_REMINDER_HOURS),
            # Orders about to be cancelled anyway are not worth a reminder.
            placed_at__gt=_older_than(now, hours=settings.ORDER_AUTO_CANCEL_HOURS),
        )
        .order_by("placed_at")
        .values_list("pk", flat=True)[:BATCH]
    )
    return sum(_remind_one(order_id, now) for order_id in list(due))


def _remind_one(order_id: uuid.UUID, now: datetime) -> bool:
    """Remind for one order, unless it has changed since it was found. True if a reminder went."""
    with transaction.atomic():
        order = Order.objects.select_for_update().get(pk=order_id)
        if order.status != OrderStatus.PLACED.value or order.reminder_sent_at is not None:
            return False  # confirmed, cancelled or reminded since we looked
        order.reminder_sent_at = now
        order.version += 1  # events must carry a higher version than the last one
        order.save(update_fields=["reminder_sent_at", "version", "updated_at"])
        # due_at: when the order is cancelled if the vendor still has not confirmed it.
        due = order.placed_at + timedelta(hours=settings.ORDER_AUTO_CANCEL_HOURS)
        outbox_add(order, "order.confirmation_overdue", when=now, extra={"due_at": due.isoformat()})
        return True


def _cancel_due(orders: list[uuid.UUID], reason: str, *, only_if_unpaid: bool = False) -> int:
    """Cancel each of these as the system. One that has moved on (or, with `only_if_unpaid`,
    been paid since it was looked at) is left alone."""
    cancelled = 0
    for order_id in orders:
        try:
            order_cancel_by(
                order_id, actor=Actor.SYSTEM, reason=reason, only_if_unpaid=only_if_unpaid
            )
            cancelled += 1
        except ApplicationError as error:
            if error.extra.get("code") != "invalid_transition":
                logger.error(
                    "could not cancel order %s: %s", order_id, error.message, exc_info=True
                )
            # (invalid_transition: the order moved on while we were looking)
        except Exception:
            # One order that cannot be cancelled must not stop the others behind it.
            logger.exception("could not cancel order %s", order_id)
    return cancelled


def cancel_unconfirmed(now: datetime | None = None) -> int:
    """Cancel placed orders the vendor never confirmed. Returns how many were cancelled.

    Not an online order still waiting for its money: `cancel_unpaid_online` ends that one, and only
    after asking Razorpay. Money may have been taken that Core has not recorded (another amount
    than was asked, or Razorpay cannot be reached), and cancelling here would keep it.
    """
    now = now or timezone.now()
    due = (
        Order.objects.filter(
            ~_AWAITING_PAYMENT,
            status=OrderStatus.PLACED.value,
            placed_at__lte=_older_than(now, hours=settings.ORDER_AUTO_CANCEL_HOURS),
        )
        .order_by("placed_at")
        .values_list("pk", flat=True)[:BATCH]
    )
    return _cancel_due(list(due), "The vendor did not confirm in time")


def cancel_unpaid_online(now: datetime | None = None) -> int:
    """Cancel online orders still unpaid after the payment window, freeing their stock."""
    now = now or timezone.now()
    due = Order.objects.filter(
        status=OrderStatus.PLACED.value,
        payment_method=PaymentMethod.ONLINE.value,
        payment_status__in=[PaymentStatus.PENDING.value, PaymentStatus.FAILED.value],
        placed_at__lte=_older_than(now, minutes=settings.ONLINE_PAYMENT_TIMEOUT_MINUTES),
    ).order_by(F("payment_checked_at").asc(nulls_first=True), "placed_at")[:BATCH]
    to_cancel: list[uuid.UUID] = []
    left_alone: list[uuid.UUID] = []
    deadline = time.monotonic() + ASK_RAZORPAY_BUDGET_SECONDS
    for order in list(due):
        if time.monotonic() > deadline:
            break  # asking Razorpay is slow; the rest are looked at next time
        try:
            if late_capture_found(order):
                # The customer did pay (or something needs a person): not cancelled.
                left_alone.append(order.pk)
                continue
        except (RazorpayUnavailable, RazorpayRejected):
            logger.warning("cannot ask razorpay about %s; not cancelling it yet", order.number)
            left_alone.append(order.pk)
            continue
        to_cancel.append(order.pk)
    if left_alone:  # to the back of the queue, behind orders not yet asked about
        Order.objects.filter(pk__in=left_alone).update(payment_checked_at=now)
    # only_if_unpaid: a payment.captured webhook can land between asking Razorpay about an order
    # and cancelling it; the payment status is looked at again under the order's lock.
    return _cancel_due(to_cancel, "Payment was not completed in time", only_if_unpaid=True)


def release_orphan_reservations() -> int:
    """Free stock still held for an order that is cancelled. Cancelling frees it in the same
    transaction, so this should always find nothing; a non-zero count is logged as an error
    because it means something skipped that step."""
    order_ids = list(
        StockReservation.objects.filter(status="held", order__status=OrderStatus.CANCELLED.value)
        .values_list("order_id", flat=True)
        .distinct()[:BATCH]
    )
    for order_id in order_ids:
        with transaction.atomic():
            order = Order.objects.select_for_update().get(pk=order_id)
            if order.status == OrderStatus.CANCELLED.value:
                stock_release(order)
    if order_ids:
        logger.error("released stock still held for %d cancelled orders", len(order_ids))
    return len(order_ids)
