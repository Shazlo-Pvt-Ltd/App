"""What the monitoring system is told about waiting work: orders nobody confirmed, events nobody
sent, products nobody embedded. The alerts on these are in deploy/monitoring/alerts.yaml.

The scheduler (Celery beat) reports them, because there is always exactly one: reported by the web
or worker processes, each would send its own copy and the copies would disagree. An age is 0 when
nothing is waiting. That a value is sent at all shows that the scheduler is alive.
"""

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import datetime, timedelta

import redis
import structlog
from django.conf import settings
from django.db import close_old_connections, connection, transaction
from django.db.models import DateTimeField, Min, QuerySet
from django.utils import timezone
from opentelemetry.instrumentation.utils import suppress_instrumentation
from opentelemetry.metrics import CallbackOptions, Meter, Observation

from shazlo.catalog.models import CatalogItem
from shazlo.core.redis import state
from shazlo.orders.models import Order, OutboxEvent, WebhookEvent
from shazlo.orders.online import UNRECONCILED_OUTCOMES, refunds_failed, refunds_overdue
from shazlo.orders.states import OrderStatus, PaymentMethod, PaymentStatus
from shazlo.users.models import User

logger = structlog.get_logger(__name__)

# A query that takes longer than this is given up on: monitoring must not add to an overload.
QUERY_TIMEOUT_MS = 5000
LAST_BACKUP_KEY = "ops:backup:last_success"  # by deploy/restore-test.sh, in seconds since 1970


def _oldest_age(rows: QuerySet, field: str, now: datetime) -> list[Observation]:
    """Seconds since the oldest `field` among these rows."""
    oldest = rows.aggregate(oldest=Min(field, output_field=DateTimeField()))["oldest"]
    return [Observation(max(0.0, (now - oldest).total_seconds()) if oldest else 0.0)]


def _count(rows: QuerySet) -> list[Observation]:
    return [Observation(rows.count())]


def _unconfirmed(now: datetime) -> list[Observation]:
    """Orders whose vendor has to act. An online order starts waiting for its vendor once paid."""
    waiting = Order.objects.filter(status=OrderStatus.PLACED.value).exclude(
        payment_method=PaymentMethod.ONLINE.value,
        payment_status__in=[PaymentStatus.PENDING.value, PaymentStatus.FAILED.value],
    )
    return _oldest_age(waiting, "placed_at", now)


def _unpaid_online(now: datetime) -> list[Observation]:
    unpaid = Order.objects.filter(
        status=OrderStatus.PLACED.value,
        payment_method=PaymentMethod.ONLINE.value,
        payment_status__in=[PaymentStatus.PENDING.value, PaymentStatus.FAILED.value],
    )
    return _oldest_age(unpaid, "placed_at", now)


def _unreconciled(now: datetime) -> list[Observation]:
    recent = WebhookEvent.objects.filter(received_at__gte=now - timedelta(days=7))
    return _count(recent.filter(outcome__in=UNRECONCILED_OUTCOMES))


def _stuck_refunds(now: datetime) -> list[Observation]:
    return [Observation(refunds_overdue(now).count() + refunds_failed().count())]


def _outbox_waiting(now: datetime) -> list[Observation]:
    if not settings.OUTBOX_PUBLISHING_ENABLED:
        return [Observation(0.0)]  # events are meant to wait until it is switched on
    waiting = OutboxEvent.objects.filter(published_at__isnull=True, failed_at__isnull=True)
    return _oldest_age(waiting, "created_at", now)


def _outbox_failed(now: datetime) -> list[Observation]:
    return _count(OutboxEvent.objects.filter(published_at__isnull=True, failed_at__isnull=False))


def _not_embedded(now: datetime) -> list[Observation]:
    waiting = CatalogItem.objects.filter(
        status=CatalogItem.Status.APPROVED, feed_eligible=False, embedding_failed_at__isnull=True
    )
    return _oldest_age(waiting, "updated_at", now)


def _embedding_failed(now: datetime) -> list[Observation]:
    approved = CatalogItem.objects.filter(status=CatalogItem.Status.APPROVED)
    return _count(approved.filter(embedding_failed_at__isnull=False))


def _firebase_deletions(now: datetime) -> list[Observation]:
    pending = User.objects.filter(deleted_at__isnull=False, external_auth_id__isnull=False)
    return _oldest_age(pending, "deleted_at", now)


def _backup_age(now: datetime) -> list[Observation]:
    """Of the newest backup that was also restored as a test. Nothing is reported while there has
    never been one: the alert watches for that too."""
    last = state().get(LAST_BACKUP_KEY)
    return [Observation(max(0.0, now.timestamp() - float(last)))] if last else []


def _broker() -> redis.Redis:
    return redis.Redis.from_url(settings.CELERY_BROKER_URL, socket_timeout=5)


def _queued(now: datetime) -> list[Observation]:
    broker = _broker()
    try:
        # Celery keeps each queue in a Redis list of the same name.
        return [
            Observation(int(broker.llen(queue.name)), {"queue": queue.name})  # type: ignore[arg-type]
            for queue in settings.CELERY_TASK_QUEUES
        ]
    finally:
        broker.close()


@dataclass(frozen=True)
class Gauge:
    name: str
    unit: str
    description: str
    read: Callable[[datetime], list[Observation]]


GAUGES = (
    Gauge(
        "orders.unconfirmed.oldest_age",
        "s",
        "Longest wait of an order for its vendor",
        _unconfirmed,
    ),
    Gauge("orders.unpaid_online.oldest_age", "s", "Oldest unpaid online order", _unpaid_online),
    Gauge(
        "payments.unreconciled",
        "{event}",
        "Payment webhooks of the last week that need a person",
        _unreconciled,
    ),
    Gauge(
        "refunds.stuck",
        "{refund}",
        "Online refunds that failed, or that Razorpay has not finished within a day",
        _stuck_refunds,
    ),
    Gauge(
        "outbox.waiting.oldest_age", "s", "Oldest event not sent to vendor-admin", _outbox_waiting
    ),
    Gauge("outbox.failed", "{event}", "Events given up on, waiting for a person", _outbox_failed),
    Gauge(
        "embeddings.waiting.oldest_age",
        "s",
        "Oldest approved product with no vector",
        _not_embedded,
    ),
    Gauge("embeddings.failed", "{product}", "Products whose embedding failed", _embedding_failed),
    Gauge(
        "firebase.deletions.oldest_age",
        "s",
        "Oldest deleted account whose Firebase user still exists",
        _firebase_deletions,
    ),
    Gauge("backup.age", "s", "Age of the newest backup that is known to restore", _backup_age),
    Gauge("tasks.queued", "{task}", "Tasks waiting in each Celery queue", _queued),
)


def register(meter: Meter) -> None:
    for gauge in GAUGES:
        meter.create_observable_gauge(
            gauge.name,
            callbacks=[_callback(gauge)],
            unit=gauge.unit,
            description=gauge.description,
        )


def _callback(gauge: Gauge) -> Callable[[CallbackOptions], Iterable[Observation]]:
    def observe(_: CallbackOptions) -> Iterable[Observation]:
        try:
            # Not traced: a trace every minute for each of these would only bury the others.
            with suppress_instrumentation(), transaction.atomic(), connection.cursor() as cursor:
                cursor.execute(f"SET LOCAL statement_timeout = {QUERY_TIMEOUT_MS}")
                return gauge.read(timezone.now())
        except Exception:
            # Sent as nothing, which the "no data" alert notices. The other gauges go on.
            logger.exception("could not read a gauge", gauge=gauge.name)
            return []
        finally:
            if not connection.in_atomic_block:
                close_old_connections()

    return observe
