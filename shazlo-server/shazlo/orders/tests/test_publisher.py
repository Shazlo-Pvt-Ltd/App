"""The outbox publisher: sends Core's events to the vendor-admin service, in order for each order,
again later when that fails, and never two at once for the same row."""

import logging
import threading
import time
import uuid
from datetime import timedelta
from typing import Any

import pytest
from django.db import connection, transaction
from django.utils import timezone

from shazlo.integrations.vendor_admin import Answer
from shazlo.orders import publisher
from shazlo.orders.models import OutboxEvent
from shazlo.orders.publisher import outbox_retry, publish_due
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import make_serviceable, place_order
from shazlo.orders.transitions import order_confirm, order_ship

ACCEPTED = Answer(200, {"status": "accepted"})


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


class Receiver:
    """A pretend vendor-admin service: records what it was sent and answers from a script (the
    last answer repeats)."""

    def __init__(self, *answers: Answer, pause: float = 0.0) -> None:
        self.answers = list(answers) or [ACCEPTED]
        self.sent: list[dict[str, Any]] = []
        self.pause = pause
        self._lock = threading.Lock()

    def send_event(self, envelope: dict[str, Any]) -> Answer:
        time.sleep(self.pause)
        with self._lock:
            self.sent.append(envelope)
            return self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]

    def types(self) -> list[str]:
        return [envelope["type"] for envelope in self.sent]


class Recorder:
    def __init__(self) -> None:
        self.added: list[dict[str, str]] = []

    def add(self, amount: int, attributes: dict[str, str]) -> None:
        assert amount == 1
        self.added.append(dict(attributes))


@pytest.fixture(autouse=True)
def publishing_on(settings: Any) -> None:
    settings.OUTBOX_PUBLISHING_ENABLED = True


@pytest.fixture
def counted(monkeypatch: pytest.MonkeyPatch) -> Recorder:
    recorder = Recorder()
    monkeypatch.setattr(publisher, "DELIVERIES", recorder)
    return recorder


def row(order_id: uuid.UUID, event_type: str = "order.placed") -> OutboxEvent:
    return OutboxEvent.objects.get(aggregate_id=order_id, type=event_type)


# --- sending -----------------------------------------------------------------------------------


@pytest.mark.django_db
def test_nothing_is_sent_while_publishing_is_switched_off(settings: Any) -> None:
    settings.OUTBOX_PUBLISHING_ENABLED = False
    order, _ = place_order()
    receiver = Receiver()
    assert publish_due(client=receiver) == 0
    assert receiver.sent == []
    assert row(order.pk).published_at is None


@pytest.mark.django_db
def test_a_delivered_event_is_marked_published(counted: Recorder) -> None:
    order, _ = place_order()
    receiver = Receiver()
    assert publish_due(client=receiver) == 1
    event = row(order.pk)
    assert event.published_at is not None
    assert event.attempts == 1
    assert receiver.sent == [publisher.envelope(event)]
    assert counted.added == [{"outcome": "delivered", "type": "order.placed"}]


@pytest.mark.django_db
def test_a_published_event_is_not_sent_again() -> None:
    place_order()
    receiver = Receiver()
    publish_due(client=receiver)
    publish_due(client=receiver)
    assert len(receiver.sent) == 1


@pytest.mark.parametrize("status", ["duplicate", "stale"])
@pytest.mark.django_db
def test_a_receiver_that_already_holds_the_event_counts_as_delivered(status: str) -> None:
    order, _ = place_order()
    publish_due(client=Receiver(Answer(200, {"status": status})))
    assert row(order.pk).published_at is not None


# --- trying again ------------------------------------------------------------------------------


@pytest.mark.django_db
def test_an_event_not_delivered_waits_before_it_is_tried_again(counted: Recorder) -> None:
    order, _ = place_order()
    now = timezone.now()
    receiver = Receiver(Answer(None, None, "ConnectError: refused"))
    publish_due(client=receiver, now=now)
    event = row(order.pk)
    assert event.published_at is None
    assert event.failed_at is None
    assert event.attempts == 1
    assert event.next_attempt_at == now + timedelta(minutes=1)
    assert "ConnectError" in event.last_error
    assert counted.added == [{"outcome": "retry", "type": "order.placed"}]

    publish_due(client=receiver, now=now + timedelta(seconds=59))
    assert len(receiver.sent) == 1
    publish_due(client=Receiver(), now=now + timedelta(minutes=1))
    assert row(order.pk).published_at is not None


@pytest.mark.django_db
def test_after_six_tries_an_event_has_failed_for_good(
    counted: Recorder, caplog: pytest.LogCaptureFixture
) -> None:
    order, _ = place_order()
    receiver = Receiver(Answer(503, None))
    when = timezone.now()
    for _ in range(6):
        publish_due(client=receiver, now=when)
        when = when + timedelta(hours=13)
    event = row(order.pk)
    assert (event.attempts, event.published_at) == (6, None)
    assert event.failed_at is not None
    assert "503" in event.last_error
    assert "outbox event failed for good" in caplog.text
    assert counted.added[-1] == {"outcome": "failed", "type": "order.placed"}
    publish_due(client=receiver, now=when + timedelta(days=30))
    assert len(receiver.sent) == 6


@pytest.mark.parametrize("status_code", [400, 409, 413, 422])
@pytest.mark.django_db
def test_an_event_the_receiver_refuses_has_failed_at_once(
    status_code: int, caplog: pytest.LogCaptureFixture
) -> None:
    order, _ = place_order()
    publish_due(client=Receiver(Answer(status_code, {"extra": {"code": "invalid_event"}})))
    event = row(order.pk)
    assert event.attempts == 1
    assert event.failed_at is not None
    assert str(status_code) in event.last_error
    assert "outbox event failed for good" in caplog.text


@pytest.mark.django_db
def test_a_failed_event_is_logged_without_its_payload(caplog: pytest.LogCaptureFixture) -> None:
    """The payload holds the customer's name, phone and address."""
    caplog.set_level(logging.INFO)
    order, _ = place_order()
    publish_due(client=Receiver(Answer(422, None)))
    assert str(row(order.pk).pk) in caplog.text
    assert order.customer_phone not in caplog.text
    assert order.customer_name not in caplog.text


# --- in order, for each order ------------------------------------------------------------------


@pytest.mark.django_db
def test_an_orders_events_go_out_in_the_order_they_happened() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    order_ship(order.pk)
    receiver = Receiver()
    publish_due(client=receiver)
    assert receiver.types() == ["order.placed", "order.status_changed", "order.status_changed"]
    versions = [envelope["payload"]["version"] for envelope in receiver.sent]
    assert versions == sorted(versions)


@pytest.mark.django_db
def test_a_later_event_waits_while_an_earlier_one_for_the_same_order_is_not_delivered() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    now = timezone.now()
    receiver = Receiver(Answer(503, None))
    publish_due(client=receiver, now=now)
    assert receiver.types() == ["order.placed"]
    assert row(order.pk, "order.status_changed").attempts == 0

    later = Receiver()
    publish_due(client=later, now=now + timedelta(minutes=1))
    assert later.types() == ["order.placed", "order.status_changed"]


@pytest.mark.django_db
def test_a_failed_event_holds_back_its_orders_later_events_until_it_is_retried() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    publish_due(client=Receiver(Answer(422, None)))
    assert row(order.pk).failed_at is not None

    receiver = Receiver()
    publish_due(client=receiver, now=timezone.now() + timedelta(days=1))
    assert receiver.sent == []

    assert outbox_retry([row(order.pk).pk]) == 1
    publish_due(client=receiver)
    assert receiver.types() == ["order.placed", "order.status_changed"]


@pytest.mark.django_db
def test_one_orders_failed_event_does_not_hold_back_another_orders() -> None:
    stuck, _ = place_order()
    publish_due(client=Receiver(Answer(422, None)))
    other, _ = place_order()
    receiver = Receiver()
    publish_due(client=receiver)
    assert [envelope["payload"]["order_id"] for envelope in receiver.sent] == [str(other.pk)]
    assert row(stuck.pk).failed_at is not None


@pytest.mark.django_db
def test_retrying_starts_the_tries_over_and_leaves_other_events_alone() -> None:
    order, _ = place_order()
    publish_due(client=Receiver(Answer(422, None)))
    delivered, _ = place_order()
    publish_due(client=Receiver())
    waiting, _ = place_order()
    publish_due(client=Receiver(Answer(503, None)))
    event = row(order.pk)
    assert outbox_retry([event.pk, row(delivered.pk).pk, row(waiting.pk).pk]) == 1
    assert row(waiting.pk).attempts == 1  # its own schedule goes on
    event.refresh_from_db()
    assert (event.failed_at, event.next_attempt_at, event.attempts, event.last_error) == (
        None,
        None,
        0,
        "",
    )


# --- claims: one sender per row ----------------------------------------------------------------


@pytest.mark.django_db
def test_an_event_another_publisher_has_claimed_is_left_to_it() -> None:
    order, _ = place_order()
    now = timezone.now()
    OutboxEvent.objects.filter(aggregate_id=order.pk).update(
        claimed_until=now + timedelta(seconds=30)
    )
    receiver = Receiver()
    publish_due(client=receiver, now=now)
    assert receiver.sent == []
    publish_due(client=receiver, now=now + timedelta(seconds=31))
    assert len(receiver.sent) == 1


@pytest.mark.django_db
def test_a_second_publisher_finds_nothing_while_the_first_is_sending_its_batch() -> None:
    """Everything the first publisher claimed is its own until it has finished: a second one that
    runs meanwhile sends none of it again."""
    place_order()
    place_order()
    second = Receiver()

    class First(Receiver):
        def send_event(self, envelope: dict[str, Any]) -> Answer:
            if not self.sent:  # mid-batch: the other event is claimed but not sent yet
                publish_due(client=second)
            return super().send_event(envelope)

    first = First()
    publish_due(client=first)
    assert second.sent == []
    assert len(first.sent) == 2


@pytest.mark.django_db
def test_the_claim_lasts_longer_than_a_whole_batch_takes_to_send(settings: Any) -> None:
    """A claim that ran out while its sender was still working through the batch would let a
    second publisher send the same event."""
    worst = publisher.BATCH * (settings.INTERNAL_CALL_TIMEOUT_SECONDS + 1)
    assert publisher.claim_length().total_seconds() > worst


@pytest.mark.django_db(transaction=True)
def test_two_publishers_at_once_send_each_event_once() -> None:
    orders = [place_order()[0] for _ in range(6)]
    for order in orders:
        order_confirm(order.pk)
    receiver = Receiver(pause=0.05)

    def a_moment_later() -> int:
        time.sleep(0.1)  # while the first is still working through the batch it claimed
        return publish_due(client=receiver)

    in_parallel([lambda: publish_due(client=receiver), a_moment_later])
    assert sorted(envelope["event_id"] for envelope in receiver.sent) == sorted(
        str(pk) for pk in OutboxEvent.objects.values_list("pk", flat=True)
    )
    assert OutboxEvent.objects.filter(published_at__isnull=True).count() == 0


@pytest.mark.django_db(transaction=True)
def test_a_row_another_publisher_is_claiming_is_skipped_not_waited_for() -> None:
    """Waiting would make publishers queue behind each other instead of sharing the work."""
    busy, _ = place_order()
    free, _ = place_order()
    holding = threading.Event()
    release = threading.Event()

    def hold_a_lock() -> None:
        with transaction.atomic():
            OutboxEvent.objects.select_for_update().get(aggregate_id=busy.pk)
            holding.set()
            release.wait(10)
        connection.close()

    thread = threading.Thread(target=hold_a_lock)
    thread.start()
    holding.wait(10)
    receiver = Receiver()
    started = time.monotonic()
    publish_due(client=receiver)
    took = time.monotonic() - started
    release.set()
    thread.join()
    assert [envelope["payload"]["order_id"] for envelope in receiver.sent] == [str(free.pk)]
    assert took < 5


@pytest.mark.django_db(transaction=True)
def test_no_row_is_locked_while_an_event_is_being_sent() -> None:
    """The network call can take seconds. Holding a lock across it would stall every order change
    that writes to the outbox, and whatever waits on those."""
    order, _ = place_order()
    seen: list[bool] = []

    class Checking(Receiver):
        def send_event(self, envelope: dict[str, Any]) -> Answer:
            def try_lock() -> None:
                with transaction.atomic():
                    locked = (
                        OutboxEvent.objects.select_for_update(nowait=True)
                        .filter(pk=envelope["event_id"])
                        .exists()
                    )
                    seen.append(locked)
                connection.close()

            thread = threading.Thread(target=try_lock)
            thread.start()
            thread.join()
            return ACCEPTED

    publish_due(client=Checking())
    assert seen == [True]
    assert row(order.pk).published_at is not None


# --- the admin page ----------------------------------------------------------------------------


@pytest.fixture
def plain_static_files(settings: Any) -> None:
    """The admin pages link their CSS through the static files manifest, which only collectstatic
    builds (the image does; tests do not)."""
    settings.STORAGES = {
        **settings.STORAGES,
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }


@pytest.mark.django_db
def test_the_admin_lists_failed_events_without_their_payload_and_sends_them_again(
    admin_client: Any, plain_static_files: None
) -> None:
    order, _ = place_order()
    publish_due(client=Receiver(Answer(422, None)))
    event = row(order.pk)
    listing = admin_client.get("/admin/orders/outboxevent/?delivery=failed")
    assert listing.status_code == 200
    assert str(order.pk) in listing.content.decode()
    assert order.customer_phone not in listing.content.decode()

    response = admin_client.post(
        "/admin/orders/outboxevent/",
        {"action": "send_again", "_selected_action": [str(event.pk)]},
    )
    assert response.status_code == 302
    event.refresh_from_db()
    assert event.failed_at is None


@pytest.mark.django_db
def test_events_cannot_be_written_edited_or_deleted_in_the_admin(
    admin_client: Any, plain_static_files: None
) -> None:
    order, _ = place_order()
    event = row(order.pk)
    assert admin_client.get("/admin/orders/outboxevent/add/").status_code == 403
    assert admin_client.get(f"/admin/orders/outboxevent/{event.pk}/delete/").status_code == 403
    page = admin_client.get(f"/admin/orders/outboxevent/{event.pk}/change/")
    assert page.status_code == 200
    assert 'name="_save"' not in page.content.decode()


# --- what is stored and what runs ---------------------------------------------------------------


@pytest.mark.django_db
def test_a_late_answer_never_undoes_a_delivery_another_publisher_made() -> None:
    """A claim can run out while its sender waits; another publisher then delivers the event.
    The first sender's failure, arriving later, must not mark it undelivered or failed."""
    order, _ = place_order()

    class Overtaken(Receiver):
        def send_event(self, envelope: dict[str, Any]) -> Answer:
            OutboxEvent.objects.filter(pk=envelope["event_id"]).update(published_at=timezone.now())
            return Answer(422, None)

    publish_due(client=Overtaken())
    event = row(order.pk)
    assert event.published_at is not None
    assert event.failed_at is None


@pytest.mark.django_db
def test_only_the_status_and_the_receivers_code_are_kept_from_a_refusal() -> None:
    """The receiver's message can quote the event back, and the event holds personal data."""
    order, _ = place_order()
    refusal = {"message": f"bad phone {order.customer_phone}", "extra": {"code": "invalid_event"}}
    publish_due(client=Receiver(Answer(422, refusal)))
    assert row(order.pk).last_error == "HTTP 422 invalid_event"


@pytest.mark.django_db
def test_code_from_before_the_delivery_columns_can_still_write_an_event() -> None:
    """During a deploy the old code keeps running for a moment after the migration, and every
    order it places writes an outbox row without the new columns."""
    with connection.cursor() as cursor:
        cursor.execute(
            "INSERT INTO orders_outboxevent"
            " (id, type, aggregate_id, version, payload, created_at, attempts)"
            " VALUES (%s, 'order.placed', %s, 1, '{}', now(), 0)",
            [str(uuid.uuid4()), str(uuid.uuid4())],
        )
    assert OutboxEvent.objects.get().last_error == ""


@pytest.mark.django_db
def test_the_publisher_and_the_erasure_are_on_the_beat_schedule() -> None:
    from config.celery import app

    schedule = {entry["task"]: entry for entry in app.conf["CELERY_BEAT_SCHEDULE"].values()}
    assert schedule["shazlo.orders.tasks.publish_outbox"]["schedule"] == 60.0
    assert schedule["shazlo.orders.tasks.erase_deleted_customers"]["schedule"] == 300.0


@pytest.mark.django_db
def test_the_tasks_run_the_publisher_and_the_erasure(monkeypatch: pytest.MonkeyPatch) -> None:
    from shazlo.orders import tasks

    ran: list[str] = []

    def run(name: str) -> Any:
        def job() -> int:
            ran.append(name)
            return 0

        return job

    monkeypatch.setattr(publisher, "publish_due", run("publish"))
    monkeypatch.setattr(tasks.erasure, "deleted_customers_erase", run("erase"))
    tasks.publish_outbox()
    tasks.erase_deleted_customers()
    assert ran == ["publish", "erase"]
