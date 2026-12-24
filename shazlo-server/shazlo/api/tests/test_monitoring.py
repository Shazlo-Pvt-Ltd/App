"""The gauges about waiting work that the alerts in deploy/monitoring/alerts.yaml watch."""

import re
import uuid
from collections.abc import Callable
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
import redis
import yaml
from django.conf import settings as django_settings
from django.utils import timezone
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader

from shazlo.api import monitoring
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.core.redis import state
from shazlo.orders.models import Order, OutboxEvent, Refund, WebhookEvent
from shazlo.orders.tests.factories import (
    OrderFactory,
    OutboxEventFactory,
    PaymentFactory,
    RefundFactory,
)
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db

HOUR = 3600.0
Read = Callable[[], dict[str, float]]


@pytest.fixture
def read() -> Read:
    """What one export would send, as {metric or metric/label: value}."""
    reader = InMemoryMetricReader()
    monitoring.register(MeterProvider(metric_readers=[reader]).get_meter("test"))

    def values() -> dict[str, float]:
        data = reader.get_metrics_data()
        found: dict[str, float] = {}
        for resource in data.resource_metrics if data else []:
            for scope in resource.scope_metrics:
                for metric in scope.metrics:
                    for point in metric.data.data_points:
                        label = "/".join(str(v) for v in (point.attributes or {}).values())
                        found[f"{metric.name}/{label}" if label else metric.name] = float(
                            point.value  # type: ignore[union-attr]
                        )
        return found

    return values


def hours_ago(hours: float) -> Any:
    return timezone.now() - timedelta(hours=hours)


def near(hours: float) -> Any:
    return pytest.approx(hours * HOUR, abs=30)


def test_with_nothing_waiting_everything_is_reported_as_zero(read: Read, settings: Any) -> None:
    """Zero, not silence: an alert on a missing metric is how a dead scheduler is noticed."""
    settings.OUTBOX_PUBLISHING_ENABLED = True
    values = read()
    values.pop("backup.age", None)  # the one that is about something having happened
    names = {name.split("/")[0] for name in values}
    assert names == {gauge.name for gauge in monitoring.GAUGES} - {"backup.age"}
    assert set(values.values()) == {0.0}


def test_orders_the_vendor_has_not_confirmed(read: Read) -> None:
    for hours, extra in (
        (3, {}),
        (30, {}),
        (50, {"status": "confirmed"}),
        (50, {"payment_method": "online", "payment_status": "pending"}),
    ):
        order = OrderFactory.create(**extra)
        Order.objects.filter(pk=order.pk).update(placed_at=hours_ago(hours))
    values = read()
    assert values["orders.unconfirmed.oldest_age"] == near(30)
    assert values["orders.unpaid_online.oldest_age"] == near(50)


def test_a_paid_online_order_waits_for_its_vendor_like_any_other(read: Read) -> None:
    order = OrderFactory.create(payment_method="online", payment_status="paid")
    Order.objects.filter(pk=order.pk).update(placed_at=hours_ago(5))
    values = read()
    assert values["orders.unconfirmed.oldest_age"] == near(5)
    assert values["orders.unpaid_online.oldest_age"] == 0


def outbox(hours: float, **extra: Any) -> None:
    event = OutboxEventFactory.create(**extra)
    OutboxEvent.objects.filter(pk=event.pk).update(created_at=hours_ago(hours))


def test_the_outbox(read: Read, settings: Any) -> None:
    settings.OUTBOX_PUBLISHING_ENABLED = True
    outbox(9, published_at=timezone.now())
    outbox(2)
    outbox(7, failed_at=timezone.now())
    outbox(8, failed_at=timezone.now())
    values = read()
    # A failed event is counted as failed; its age would keep the backlog alert ringing for the
    # same thing.
    assert values["outbox.waiting.oldest_age"] == near(2)
    assert values["outbox.failed"] == 2


def test_an_outbox_that_is_switched_off_is_not_a_backlog(read: Read, settings: Any) -> None:
    settings.OUTBOX_PUBLISHING_ENABLED = False
    outbox(500)
    assert read()["outbox.waiting.oldest_age"] == 0


def test_products_waiting_for_an_embedding(read: Read) -> None:
    def product(hours: float, **extra: Any) -> None:
        item = CatalogItemFactory.create(**extra)
        CatalogItem.objects.filter(pk=item.pk).update(updated_at=hours_ago(hours))

    product(4, feed_eligible=False, status="approved")
    product(90, feed_eligible=False, status="draft")
    product(90, feed_eligible=True, status="approved")
    product(6, feed_eligible=False, status="approved", embedding_failed_at=timezone.now())
    values = read()
    assert values["embeddings.waiting.oldest_age"] == near(4)
    assert values["embeddings.failed"] == 1


def test_firebase_users_of_deleted_accounts(read: Read) -> None:
    UserFactory.create(deleted_at=hours_ago(5), external_auth_id=None)
    UserFactory.create(deleted_at=hours_ago(2), external_auth_id="uid-waiting")
    UserFactory.create(external_auth_id="uid-in-use")
    assert read()["firebase.deletions.oldest_age"] == near(2)


def test_how_old_the_last_good_backup_is(read: Read) -> None:
    key = monitoring.LAST_BACKUP_KEY
    before = state().get(key)
    try:
        state().delete(key)
        assert "backup.age" not in read()  # the alert on a missing value rings
        state().set(key, int(hours_ago(30).timestamp()))
        assert read()["backup.age"] == near(30)
    finally:
        state().delete(key) if before is None else state().set(key, before)


def test_payments_that_need_a_person(read: Read) -> None:
    for outcome in ("amount_mismatch", "malformed", "processed"):
        WebhookEvent.objects.create(
            event_id=uuid.uuid4().hex, outcome=outcome, type="payment.captured", payload={}
        )
    assert read()["payments.unreconciled"] == 2


def test_refunds_that_are_stuck(read: Read) -> None:
    def refund(hours: float, status: str, provider: str = "razorpay", payment: Any = None) -> Any:
        payment = payment or PaymentFactory.create(provider=provider)
        made = RefundFactory.create(
            payment=payment, order=payment.order, status=status, amount_paise=100
        )
        Refund.objects.filter(pk=made.pk).update(created_at=hours_ago(hours))
        return payment

    refund(25, "pending")
    refund(23, "pending")
    refund(1, "failed")
    refund(500, "failed", provider="cash")  # paid back by hand
    replaced = refund(5, "failed")
    refund(4, "pending", payment=replaced)
    assert read()["refunds.stuck"] == 2


def test_queue_lengths(read: Read) -> None:
    broker = redis.Redis.from_url(django_settings.CELERY_BROKER_URL)
    try:
        broker.rpush("notifications", "a", "b", "c")
        values = read()
        assert values["tasks.queued/notifications"] == 3
        assert values["tasks.queued/default"] == values["tasks.queued/embeddings"] == 0
    finally:
        broker.delete("notifications")


def test_one_gauge_that_cannot_be_read_does_not_hide_the_others(
    read: Read, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    UserFactory.create(deleted_at=hours_ago(2), external_auth_id="uid-waiting")
    monkeypatch.setattr(
        monitoring, "_broker", lambda: redis.Redis(host="127.0.0.1", port=1, socket_timeout=1)
    )
    values = read()
    assert not [name for name in values if name.startswith("tasks.queued")]
    assert values["firebase.deletions.oldest_age"] == near(2)
    assert "tasks.queued" in caplog.text


def test_the_scheduler_is_the_one_process_that_reports_them() -> None:
    """Two processes would report the same thing twice, and one of them would go stale."""
    from celery.signals import beat_init, worker_process_init

    from config import celery

    assert celery._init_beat in [ref() for _, ref in beat_init.receivers]
    assert celery._init_beat not in [ref() for _, ref in worker_process_init.receivers]


# --- what watches them ----------------------------------------------------------------------------

FROM_THE_COLLECTOR = {  # deploy/otel-collector.yaml; names as they arrived in Prometheus
    "httpcheck_status",
    "system_cpu_time_seconds_total",
    "system_filesystem_utilization_ratio",
    "system_memory_utilization_ratio",
    "tlscheck_time_left_seconds",
    "target_info",
}
FROM_THE_APP = {
    "graphql_operation_duration_seconds_bucket",
    "graphql_operation_duration_seconds_count",
    "graphql_refused_total",
    "http_server_request_duration_seconds_count",  # its name depends on tracing.py; tested there
    "tasks_runs_total",
}
MONITORING = Path(django_settings.BASE_DIR) / "deploy/monitoring"


def prometheus_name(gauge: monitoring.Gauge) -> str:
    return gauge.name.replace(".", "_") + ("_seconds" if gauge.unit == "s" else "")


@pytest.mark.parametrize("file", ["alerts.yaml", "dashboard.json"])
def test_alerts_and_dashboard_ask_for_metrics_that_exist(file: str) -> None:
    """A renamed metric leaves its alert silent for ever, which looks like good news."""
    gauges = {prometheus_name(gauge) for gauge in monitoring.GAUGES}
    known = gauges | FROM_THE_APP | FROM_THE_COLLECTOR
    text = (MONITORING / file).read_text("utf-8")
    used = set(
        re.findall(r"\b[a-z]+(?:_[a-z]+)+(?=\{|\) (?:>=?|<) |\)$| offset|\[)", text, re.M)
    ) - {"deployment_environment", "service_version"}
    assert used - known == set()
    if file == "alerts.yaml":
        assert gauges <= {name for name in known if name in text}, "a gauge no alert watches"


def test_every_alert_says_what_to_do() -> None:
    rules = yaml.safe_load((MONITORING / "alerts.yaml").read_text("utf-8"))
    names = {rule["alert"] for group in rules["groups"] for rule in group["rules"]}
    runbook = Path(django_settings.BASE_DIR).parent / "docs/runbooks/monitoring.md"
    described = set(re.findall(r"^\| `(\w+)` \|", runbook.read_text("utf-8"), re.M))
    assert names == described
