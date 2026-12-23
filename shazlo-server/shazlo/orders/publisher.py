"""Sending Core's events (the outbox) to the vendor-admin service (docs/05-api-design.md 8.3).

Beat calls `publish_due` every minute; it does nothing unless OUTBOX_PUBLISHING_ENABLED is on.
Each round claims a batch of events and sends them one by one:

- **In order for each order.** Only an order's oldest event not yet delivered can be claimed, so
  `order.placed` always arrives before that order's later changes. An event that has failed for
  good holds its order's later events back until an admin sends it again (`outbox_retry`).
- **One sender per event.** The claim (`claimed_until`) is written and committed before anything
  is sent, so no lock is held across the network call. If a sender dies, its claim runs out and
  another publisher sends the event again; the receiver ignores the copy by its `event_id`.
- **Again later** when it does not arrive, on the schedule in shazlo/orders/delivery.py.

Delivery is at least once: a crash between the receiver's answer and our update sends the event
a second time.
"""

import logging
import time
import uuid
from collections.abc import Iterable
from datetime import datetime, timedelta
from typing import Any, Protocol

from django.conf import settings
from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from shazlo.core.observability.metrics import meter
from shazlo.integrations.vendor_admin import Answer, vendor_admin
from shazlo.orders.delivery import Outcome, next_attempt_at, outcome
from shazlo.orders.models import OutboxEvent

logger = logging.getLogger(__name__)

ENVELOPE_VERSION = 1  # the shape of Core's envelope (contracts/events/envelope.schema.json)
BATCH = 20
# Beat sends this every 60 seconds; a round stops claiming before the next one starts.
ROUND_SECONDS = 45
MAX_ERROR_LENGTH = 300  # OutboxEvent.last_error

DELIVERIES = meter.create_counter(
    "outbox.deliveries",
    unit="{event}",
    description="Tries to send an outbox event, by outcome (delivered, retry, failed) and type",
)


class Sender(Protocol):
    def send_event(self, envelope: dict[str, Any]) -> Answer: ...


def claim_length() -> timedelta:
    """Long enough for a whole batch at the call timeout, twice over: a claim that ran out while
    its sender was still working through the batch would let another publisher send the same
    event."""
    return timedelta(seconds=2 * BATCH * (settings.INTERNAL_CALL_TIMEOUT_SECONDS + 1))


def envelope(event: OutboxEvent) -> dict[str, Any]:
    """The event as it is sent. Rows written before events carried `occurred_at` use the time
    the row was written."""
    occurred_at = event.payload.get("occurred_at") or event.created_at.isoformat()
    return {
        "event_id": str(event.pk),
        "type": event.type,
        "version": ENVELOPE_VERSION,
        "occurred_at": occurred_at,
        "producer": "core",
        "payload": event.payload,
    }


def publish_due(*, now: datetime | None = None, client: Sender | None = None) -> int:
    """Send every event that is due, until none is left or the round's time is up. Returns how
    many were delivered."""
    if not settings.OUTBOX_PUBLISHING_ENABLED:
        return 0
    sender = client or vendor_admin()
    started = time.monotonic()
    delivered = 0
    while time.monotonic() - started < ROUND_SECONDS:
        claimed = _claim(now or timezone.now())
        if not claimed:
            break
        for event in claimed:
            delivered += _send(event, sender, now or timezone.now())
    return delivered


def outbox_retry(event_ids: Iterable[uuid.UUID]) -> int:
    """Send these failed events again, with a fresh set of tries. Events that have not failed
    are left alone. Returns how many were reset."""
    return OutboxEvent.objects.filter(
        pk__in=list(event_ids), failed_at__isnull=False, published_at__isnull=True
    ).update(failed_at=None, next_attempt_at=None, attempts=0, last_error="", claimed_until=None)


def _claim(now: datetime) -> list[OutboxEvent]:
    """Claim up to a batch of due events, each the oldest undelivered event of its order."""
    earlier_waiting = OutboxEvent.objects.filter(
        aggregate_id=OuterRef("aggregate_id"),
        version__lt=OuterRef("version"),
        published_at__isnull=True,
    )
    with transaction.atomic():
        due = list(
            OutboxEvent.objects.select_for_update(skip_locked=True)
            .filter(published_at__isnull=True, failed_at__isnull=True)
            .filter(Q(next_attempt_at__isnull=True) | Q(next_attempt_at__lte=now))
            .filter(Q(claimed_until__isnull=True) | Q(claimed_until__lte=now))
            .exclude(Exists(earlier_waiting))
            .order_by("created_at")[:BATCH]
        )
        OutboxEvent.objects.filter(pk__in=[event.pk for event in due]).update(
            claimed_until=now + claim_length()
        )
    return due


def _send(event: OutboxEvent, sender: Sender, now: datetime) -> int:
    """Send one claimed event and record what happened. 1 if it was delivered."""
    answer = sender.send_event(envelope(event))
    result = outcome(answer.status_code, answer.body)
    attempts = event.attempts + 1
    changes: dict[str, Any] = {"attempts": attempts, "claimed_until": None}
    if result is Outcome.DELIVERED:
        changes.update(published_at=now, next_attempt_at=None, last_error="")
        label = "delivered"
    else:
        error = _describe(answer)[:MAX_ERROR_LENGTH]
        retry_at = next_attempt_at(attempts, now) if result is Outcome.RETRY else None
        changes.update(last_error=error, next_attempt_at=retry_at)
        if retry_at is None:
            changes["failed_at"] = now
            label = "failed"
            # The payload holds the customer's name, phone and address: never logged.
            logger.error(
                "outbox event failed for good: %s %s for %s after %d tries: %s",
                event.pk,
                event.type,
                event.aggregate_id,
                attempts,
                error,
            )
        else:
            label = "retry"
    # Another publisher may have delivered it after this claim ran out: a delivered event stays so.
    OutboxEvent.objects.filter(pk=event.pk, published_at__isnull=True).update(**changes)
    DELIVERIES.add(1, {"outcome": label, "type": event.type})
    return 1 if result is Outcome.DELIVERED else 0


def _describe(answer: Answer) -> str:
    """Why an event did not arrive, in words that are safe to store and log: the status and the
    receiver's error code, never the rest of its answer."""
    if answer.status_code is None:
        return answer.error or "no answer"
    code = ""
    if isinstance(answer.body, dict) and isinstance(answer.body.get("extra"), dict):
        found = answer.body["extra"].get("code")
        code = f" {found}" if isinstance(found, str) else ""
    return f"HTTP {answer.status_code}{code}"
