"""Every event Core writes, made the real way, is a valid delivery under contracts/events/.

The receiver reads these and nothing else, so an event that breaks its schema is a contract break
even if Core never notices."""

import json
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator

from shazlo.orders.erasure import deleted_customers_erase
from shazlo.orders.models import Order, OutboxEvent
from shazlo.orders.payments import payment_collect
from shazlo.orders.publisher import envelope
from shazlo.orders.refunds import refund_issue, refund_process
from shazlo.orders.tests.support import delivered_order, make_serviceable, place_order
from shazlo.orders.timers import send_confirmation_reminders
from shazlo.orders.transitions import order_confirm
from shazlo.users.services import user_anonymise

pytestmark = pytest.mark.django_db

EVENTS_DIR = Path(__file__).resolve().parents[4] / "contracts" / "events"


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def schema(name: str) -> Draft202012Validator:
    loaded = json.loads((EVENTS_DIR / f"{name}.schema.json").read_text(encoding="utf-8"))
    return Draft202012Validator(loaded, format_checker=Draft202012Validator.FORMAT_CHECKER)


def every_event_core_writes() -> list[OutboxEvent]:
    placed, _ = place_order()
    order_confirm(placed.pk)
    send_confirmation_reminders(now=placed.placed_at + timedelta(days=30))  # nothing due: confirmed
    waiting, _ = place_order()
    send_confirmation_reminders(now=waiting.placed_at + timedelta(hours=13))
    delivered, _ = delivered_order()
    payment_collect(delivered.pk, delivered.total_paise)
    refund = refund_issue(delivered.pk, 100, "goodwill")
    refund_process(refund.pk, reference="UPI-123")
    user_anonymise(delivered.customer)
    deleted_customers_erase()
    return list(OutboxEvent.objects.order_by("created_at"))


def test_core_writes_every_event_type_the_contract_names() -> None:
    names = set(
        json.loads((EVENTS_DIR / "envelope.schema.json").read_text(encoding="utf-8"))["properties"][
            "type"
        ]["enum"]
    )
    assert {event.type for event in every_event_core_writes()} == names


def test_every_event_core_writes_is_a_valid_delivery() -> None:
    for event in every_event_core_writes():
        sent = envelope(event)
        schema("envelope").validate(sent)
        schema(event.type).validate(sent["payload"])


def test_the_envelope_carries_the_events_id_and_the_time_it_happened() -> None:
    order, _ = place_order()
    event = OutboxEvent.objects.get(aggregate_id=order.pk)
    sent = envelope(event)
    assert sent["event_id"] == str(event.pk)
    assert (sent["type"], sent["version"], sent["producer"]) == ("order.placed", 1, "core")
    assert sent["occurred_at"] == sent["payload"]["occurred_at"]
    assert sent["payload"]["version"] == order.version


def test_a_status_change_says_what_it_was_before_and_after_and_why() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    event = OutboxEvent.objects.get(aggregate_id=order.pk, type="order.status_changed")
    payload: dict[str, Any] = event.payload
    assert (payload["from_status"], payload["to_status"]) == ("placed", "confirmed")
    assert payload["reason"] == ""
    assert payload["version"] == Order.objects.get(pk=order.pk).version


def test_a_payment_event_names_its_order_in_order_ids() -> None:
    order, _ = delivered_order()
    payment_collect(order.pk, order.total_paise)
    event = OutboxEvent.objects.get(aggregate_id=order.pk, type="payment.captured")
    assert event.payload["order_ids"] == [str(order.pk)]
    assert event.payload["amount_paise"] == order.total_paise


def test_an_overdue_reminder_says_when_the_order_will_be_cancelled(settings: Any) -> None:
    order, _ = place_order()
    send_confirmation_reminders(now=order.placed_at + timedelta(hours=13))
    event = OutboxEvent.objects.get(aggregate_id=order.pk, type="order.confirmation_overdue")
    due = order.placed_at + timedelta(hours=settings.ORDER_AUTO_CANCEL_HOURS)
    assert event.payload["due_at"] == due.isoformat()
