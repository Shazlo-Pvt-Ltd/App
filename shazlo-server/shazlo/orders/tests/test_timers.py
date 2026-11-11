"""The order timers, with the clock set by the test."""

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from django.utils import timezone

from shazlo.orders import tasks, timers
from shazlo.orders.models import Inventory, Order, OrderStatusEvent, OutboxEvent, StockReservation
from shazlo.orders.tests.support import customer, make_serviceable, place_order
from shazlo.orders.transitions import order_cancel, order_confirm

pytestmark = pytest.mark.django_db

NOW = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def aged(
    age: timedelta, *, quantity: int = 2, method: str = "cod", stock: int = 10, **kw: Any
) -> tuple[Order, uuid.UUID]:
    """An order placed `age` before NOW."""
    order, variant_id = place_order(quantity=quantity, stock=stock, **kw)
    Order.objects.filter(pk=order.pk).update(placed_at=NOW - age, payment_method=method)
    return Order.objects.get(pk=order.pk), variant_id


def reload(order: Order) -> Order:
    return Order.objects.get(pk=order.pk)


def stock(variant_id: uuid.UUID) -> tuple[int, int]:
    row = Inventory.objects.get(pk=variant_id)
    return row.on_hand, row.reserved


H = timedelta(hours=1)
M = timedelta(minutes=1)


# --- the settings make sense ----------------------------------------------------------------


def test_the_defaults_remind_before_they_cancel(settings: Any) -> None:
    assert 0 < settings.ORDER_CONFIRM_REMINDER_HOURS < settings.ORDER_AUTO_CANCEL_HOURS
    assert (settings.ORDER_CONFIRM_REMINDER_HOURS, settings.ORDER_AUTO_CANCEL_HOURS) == (12, 48)
    assert settings.ONLINE_PAYMENT_TIMEOUT_MINUTES == 15


# --- reminders ------------------------------------------------------------------------------


def test_the_reminder_goes_out_at_twelve_hours_and_not_before() -> None:
    early, _ = aged(12 * H - M)
    due, _ = aged(12 * H)

    assert timers.send_confirmation_reminders(NOW) == 1

    assert reload(early).reminder_sent_at is None
    sent = reload(due)
    assert sent.reminder_sent_at == NOW
    assert sent.version == 2
    fact = OutboxEvent.objects.get(type="order.confirmation_overdue")
    assert (fact.aggregate_id, fact.version) == (due.pk, 2)
    assert fact.payload["status"] == "placed"


def test_an_order_is_reminded_only_once() -> None:
    order, _ = aged(13 * H)
    assert timers.send_confirmation_reminders(NOW) == 1
    assert timers.send_confirmation_reminders(NOW + 2 * H) == 0
    assert reload(order).version == 2
    assert OutboxEvent.objects.filter(type="order.confirmation_overdue").count() == 1


def test_no_reminder_for_an_order_that_is_about_to_be_cancelled_anyway() -> None:
    order, _ = aged(48 * H)
    assert timers.send_confirmation_reminders(NOW) == 0
    assert reload(order).reminder_sent_at is None


def test_no_reminder_for_a_confirmed_or_cancelled_order() -> None:
    confirmed, _ = aged(13 * H)
    order_confirm(confirmed.pk)
    user = customer()
    cancelled, _ = aged(13 * H)
    order_cancel(cancelled.customer, cancelled.pk)
    assert user  # (a different person's order is not involved)
    assert timers.send_confirmation_reminders(NOW) == 0


def test_an_order_confirmed_after_it_was_found_is_not_reminded() -> None:
    order, _ = aged(13 * H)
    order_confirm(order.pk)  # the vendor got there first
    assert timers._remind_one(order.pk, NOW) is False
    assert reload(order).reminder_sent_at is None
    assert not OutboxEvent.objects.filter(type="order.confirmation_overdue").exists()


def test_the_hours_come_from_the_settings(settings: Any) -> None:
    settings.ORDER_CONFIRM_REMINDER_HOURS = 1
    settings.ORDER_AUTO_CANCEL_HOURS = 3
    order, _ = aged(90 * M)
    assert timers.send_confirmation_reminders(NOW) == 1
    assert reload(order).reminder_sent_at is not None


# --- auto-cancel of unconfirmed orders ------------------------------------------------------------


def test_an_order_nobody_confirmed_is_cancelled_at_forty_eight_hours_and_the_stock_freed() -> None:
    early, early_variant = aged(48 * H - M)
    due, due_variant = aged(48 * H, quantity=3)
    assert stock(due_variant) == (10, 3)

    assert timers.cancel_unconfirmed(NOW) == 1

    assert reload(early).status == "placed"
    assert stock(early_variant) == (10, 2)
    cancelled = reload(due)
    assert (cancelled.status, cancelled.cancelled_by) == ("cancelled", "system")
    assert cancelled.cancel_reason == "The vendor did not confirm in time"
    assert stock(due_variant) == (10, 0)
    assert StockReservation.objects.get(order=due).status == "released"
    last = OrderStatusEvent.objects.filter(order=due).last()
    assert last is not None
    assert (last.from_status, last.to_status, last.actor_type) == ("placed", "cancelled", "system")


def test_running_it_again_does_nothing() -> None:
    order, variant_id = aged(50 * H)
    assert timers.cancel_unconfirmed(NOW) == 1
    assert timers.cancel_unconfirmed(NOW) == 0
    assert reload(order).version == 2
    assert stock(variant_id) == (10, 0)


def test_a_confirmed_order_is_never_auto_cancelled_however_old() -> None:
    order, variant_id = aged(200 * H)
    order_confirm(order.pk)
    assert timers.cancel_unconfirmed(NOW) == 0
    assert reload(order).status == "confirmed"
    assert stock(variant_id) == (10, 2)


def test_an_order_that_moved_on_after_it_was_found_is_left_alone() -> None:
    order, variant_id = aged(50 * H)
    order_confirm(order.pk)  # between the search and the cancel
    assert timers._cancel_due([order.pk], "The vendor did not confirm in time") == 0
    assert reload(order).status == "confirmed"
    assert stock(variant_id) == (10, 2)


def test_an_order_the_customer_already_cancelled_is_not_touched() -> None:
    order, _ = aged(50 * H)
    order_cancel(order.customer, order.pk, "mine")
    assert timers.cancel_unconfirmed(NOW) == 0
    assert reload(order).cancelled_by == "customer"


def test_a_big_backlog_is_worked_off_a_batch_at_a_time(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(timers, "BATCH", 2)
    for _ in range(3):
        aged(50 * H)
    assert timers.cancel_unconfirmed(NOW) == 2
    assert timers.cancel_unconfirmed(NOW) == 1
    assert timers.cancel_unconfirmed(NOW) == 0


# --- unpaid online orders -------------------------------------------------------------------


def test_an_online_order_unpaid_after_fifteen_minutes_is_cancelled() -> None:
    early, early_variant = aged(15 * M - timedelta(seconds=1), method="online")
    due, due_variant = aged(15 * M, method="online", quantity=2)

    assert timers.cancel_unpaid_online(NOW) == 1

    assert reload(early).status == "placed"
    assert stock(early_variant) == (10, 2)
    cancelled = reload(due)
    assert (cancelled.status, cancelled.cancelled_by) == ("cancelled", "system")
    assert cancelled.cancel_reason == "Payment was not completed in time"
    assert stock(due_variant) == (10, 0)


def test_a_paid_online_order_and_cash_orders_are_left_alone() -> None:
    paid, _ = aged(60 * M, method="online")
    Order.objects.filter(pk=paid.pk).update(payment_status="paid")
    cod, _ = aged(60 * M, method="cod")
    upi, _ = aged(60 * M, method="upi_on_delivery")

    assert timers.cancel_unpaid_online(NOW) == 0

    assert [reload(o).status for o in (paid, cod, upi)] == ["placed"] * 3


def test_the_payment_window_comes_from_the_settings(settings: Any) -> None:
    settings.ONLINE_PAYMENT_TIMEOUT_MINUTES = 30
    order, _ = aged(20 * M, method="online")
    assert timers.cancel_unpaid_online(NOW) == 0
    settings.ONLINE_PAYMENT_TIMEOUT_MINUTES = 10
    assert timers.cancel_unpaid_online(NOW) == 1
    assert reload(order).status == "cancelled"


# --- the safety net -------------------------------------------------------------------------


def test_stock_still_held_for_a_cancelled_order_is_freed_and_reported(
    caplog: pytest.LogCaptureFixture,
) -> None:
    order, variant_id = aged(1 * H, quantity=4)
    # Simulate the bug this exists to catch: the status changed without freeing the stock.
    Order.objects.filter(pk=order.pk).update(status="cancelled")
    assert stock(variant_id) == (10, 4)

    with caplog.at_level(logging.ERROR):
        assert timers.release_orphan_reservations() == 1

    assert stock(variant_id) == (10, 0)
    assert StockReservation.objects.get().status == "released"
    assert any("still held for 1 cancelled" in r.getMessage() for r in caplog.records)
    assert timers.release_orphan_reservations() == 0


def test_a_normal_cancellation_leaves_nothing_for_the_safety_net() -> None:
    order, _ = aged(1 * H)
    order_cancel(order.customer, order.pk)
    assert timers.release_orphan_reservations() == 0


def test_the_safety_net_ignores_orders_that_are_not_cancelled() -> None:
    order, variant_id = aged(1 * H)
    assert timers.release_orphan_reservations() == 0
    assert stock(variant_id) == (10, 2)
    assert reload(order).status == "placed"


# --- the Celery tasks -----------------------------------------------------------------------


def old(age: timedelta, **kw: Any) -> Order:
    order, _ = place_order(**kw)
    Order.objects.filter(pk=order.pk).update(placed_at=timezone.now() - age)
    return order


def test_the_tasks_run_the_same_rules_with_the_real_clock() -> None:
    reminder = old(13 * H)
    stale = old(50 * H)
    unpaid = old(30 * M)
    Order.objects.filter(pk=unpaid.pk).update(payment_method="online")

    tasks.send_confirmation_reminders.apply()
    tasks.cancel_unconfirmed_orders.apply()
    tasks.cancel_unpaid_online_orders.apply()
    tasks.release_orphan_reservations.apply()

    assert reload(reminder).reminder_sent_at is not None
    assert reload(stale).status == "cancelled"
    assert reload(unpaid).status == "cancelled"


def test_every_order_timer_is_on_the_beat_schedule() -> None:
    from config.celery import app

    scheduled = {entry["task"] for entry in app.conf.beat_schedule.values()}
    assert {
        "shazlo.orders.tasks.send_confirmation_reminders",
        "shazlo.orders.tasks.cancel_unconfirmed_orders",
        "shazlo.orders.tasks.cancel_unpaid_online_orders",
        "shazlo.orders.tasks.release_orphan_reservations",
    } <= scheduled
    unpaid = next(
        e
        for e in app.conf.beat_schedule.values()
        if e["task"].endswith("cancel_unpaid_online_orders")
    )
    assert unpaid["schedule"] <= 60  # the window is 15 minutes, so check every minute
