"""Online payments cannot be switched on half-configured."""

from pathlib import Path
from typing import Any

import pytest
from django.core.checks import Error
from django.core.management import call_command
from django.core.management.base import SystemCheckError

from shazlo.orders.checks import online_payments_are_configured, push_is_configured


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


def test_push_switched_off_has_nothing_to_check(settings: Any) -> None:
    settings.USE_FCM = False
    assert push_is_configured(None) == []


def test_push_switched_on_without_a_project_or_key_file_is_an_error(settings: Any) -> None:
    settings.USE_FCM = True
    settings.FIREBASE_SERVICE_ACCOUNT_FILE = ""
    (error,) = push_is_configured(None)
    assert error.id == "orders.E002"


def test_push_switched_on_and_configured_is_fine(settings: Any, tmp_path: Path) -> None:
    key = tmp_path / "key.json"
    key.write_text("{}", encoding="utf-8")
    settings.USE_FCM = True
    settings.FIREBASE_PROJECT_ID = "shazlo-test"
    settings.FIREBASE_SERVICE_ACCOUNT_FILE = str(key)
    assert push_is_configured(None) == []


def test_push_switched_on_with_a_key_file_that_is_not_there_is_an_error(settings: Any) -> None:
    """The check only looked at the setting: a path to no file passed, and then every send failed
    with FileNotFoundError, which is not retried, so every push was dropped."""
    settings.USE_FCM = True
    settings.FIREBASE_PROJECT_ID = "shazlo-test"
    settings.FIREBASE_SERVICE_ACCOUNT_FILE = "/no/such/key.json"
    (error,) = push_is_configured(None)
    assert error.id == "orders.E002"
