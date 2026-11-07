"""Online payments cannot be switched on half-configured."""

from typing import Any

import pytest
from django.core.checks import Error
from django.core.management import call_command
from django.core.management.base import SystemCheckError

from shazlo.orders.checks import online_payments_are_configured


def test_switched_off_there_is_nothing_to_check(settings: Any) -> None:
    settings.ONLINE_PAYMENTS_ENABLED = False
    assert online_payments_are_configured(None) == []


def test_switched_on_without_the_keys_is_an_error(settings: Any) -> None:
    settings.ONLINE_PAYMENTS_ENABLED = True
    settings.USE_RAZORPAY = False
    (error,) = online_payments_are_configured(None)
    assert isinstance(error, Error)
    assert error.id == "orders.E001"
    assert "RAZORPAY_WEBHOOK_SECRET" in (error.hint or "")


def test_switched_on_with_everything_set_is_fine(settings: Any, razorpay: Any) -> None:
    assert online_payments_are_configured(None) == []


def test_the_server_refuses_to_start_misconfigured(settings: Any) -> None:
    settings.ONLINE_PAYMENTS_ENABLED = True
    settings.USE_RAZORPAY = True
    settings.RAZORPAY_KEY_ID = ""
    with pytest.raises(SystemCheckError, match="orders.E001"):
        call_command("check")
