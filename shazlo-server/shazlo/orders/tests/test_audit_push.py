"""Regression tests for the push and API defects found by the PR 67 audit.

Each test failed on the code before its fix, for the reason in its docstring.
"""

import os
import subprocess
import sys
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest

from shazlo.orders import timers
from shazlo.orders.models import Order as OrderModel
from shazlo.orders.notifications import Kind, send_to_device
from shazlo.orders.order_graphql import Order
from shazlo.orders.tasks import notify_order
from shazlo.orders.tests.factories import OrderFactory
from shazlo.orders.tests.fake_fcm import FakeFcm
from shazlo.orders.tests.support import customer, make_serviceable, place_order
from shazlo.users.models import Device
from shazlo.users.services import device_register
from shazlo.users.tests.factories import DeviceFactory


@pytest.mark.django_db
def test_a_push_for_one_person_is_not_sent_after_their_phone_moves_to_someone_else(
    fcm: FakeFcm,
) -> None:
    """send_to_device loaded the phone by id only. device_register moves a phone's row to whoever
    signs in on it next, so A's push, still retrying, went to B's lock screen."""
    make_serviceable()
    a, b = customer(), customer()
    phone = DeviceFactory.create(user=a, push_token="shared-phone-token")
    order, _ = place_order(a)
    moved = device_register(b, push_token="shared-phone-token", platform=Device.Platform.ANDROID)
    assert (moved.pk, moved.user_id) == (phone.pk, b.pk)

    assert send_to_device(order.pk, Kind.CANCELLED, phone.pk) is None
    assert fcm.sent == []


@pytest.mark.django_db
def test_a_redelivered_notify_order_does_not_push_twice(fcm: FakeFcm) -> None:
    """Tasks are acknowledged late, so a worker that dies after fanning out gets the message
    again; every phone then received the same news twice."""
    make_serviceable()
    a = customer()
    DeviceFactory.create(user=a, push_token="phone-1")
    order, _ = place_order(a)
    notify_order.apply(args=(str(order.pk), "confirmed"))
    notify_order.apply(args=(str(order.pk), "confirmed"))  # the redelivery
    assert len(fcm.sent) == 1


@pytest.mark.django_db
def test_payment_due_at_is_shown_while_a_failed_attempt_can_still_be_retried(
    settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """paymentDueAt was only filled while the payment was pending, but the timer cancels a failed
    one at the same moment: after one failed attempt the app showed no countdown."""
    order = OrderFactory.create(payment_method="online", payment_status="failed")
    shown = Order.from_model(OrderModel.objects.get(pk=order.pk)).payment_due_at
    deadline = order.placed_at + timedelta(minutes=settings.ONLINE_PAYMENT_TIMEOUT_MINUTES)
    assert shown == deadline

    monkeypatch.setattr(timers, "late_capture_found", lambda o: False)  # Razorpay: not paid
    assert timers.cancel_unpaid_online(now=deadline + timedelta(minutes=1)) == 1
    cancelled = OrderModel.objects.get(pk=order.pk)
    assert Order.from_model(cancelled).payment_due_at is None  # nothing is due any more


def test_the_test_settings_keep_paid_services_off_whatever_the_env_says() -> None:
    """The test settings read .env and did not pin the integrations off: a developer with
    USE_MODAL=true in .env called the live embedding service from `make test`."""
    root = Path(__file__).resolve().parents[3]
    env = {
        **os.environ,
        "DJANGO_SETTINGS_MODULE": "config.django.test",
        "USE_MODAL": "true",
        "USE_FCM": "true",
        "USE_RAZORPAY": "true",
        "ONLINE_PAYMENTS_ENABLED": "true",
    }
    code = (
        "import django; django.setup(); from django.conf import settings as s; "
        "print(s.USE_MODAL, s.USE_FCM, s.USE_RAZORPAY, s.ONLINE_PAYMENTS_ENABLED)"
    )
    done = subprocess.run(  # noqa: S603 - our own interpreter and a fixed script
        [sys.executable, "-c", code], cwd=root, env=env, capture_output=True, text=True, timeout=300
    )
    assert done.stdout.split() == ["False", "False", "False", "False"], done.stderr[-2000:]
