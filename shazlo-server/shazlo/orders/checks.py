"""System checks for the orders app: refuse to start in a configuration that cannot work."""

from pathlib import Path
from typing import Any

from django.conf import settings
from django.core.checks import Error, register

from shazlo.integrations.fcm import fcm_is_configured
from shazlo.integrations.razorpay import online_payments_ready


@register()
def online_payments_are_configured(app_configs: Any, **kwargs: Any) -> list[Error]:
    """Switching online payments on without the keys would let customers place orders they can
    never pay for. Better to stop at start-up than to find out from a customer."""
    if settings.ONLINE_PAYMENTS_ENABLED and not online_payments_ready():
        return [
            Error(
                "ONLINE_PAYMENTS_ENABLED is on but online payment cannot work.",
                hint=(
                    "Set USE_RAZORPAY=true, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and "
                    "RAZORPAY_WEBHOOK_SECRET, or switch ONLINE_PAYMENTS_ENABLED off."
                ),
                id="orders.E001",
            )
        ]
    return []


@register()
def push_is_configured(app_configs: Any, **kwargs: Any) -> list[Error]:
    """USE_FCM on without a project and a service account would silently drop every message.
    A key file that is not there would make every send fail, and without a retry."""
    key_file = settings.FIREBASE_SERVICE_ACCOUNT_FILE
    if settings.USE_FCM and (not fcm_is_configured() or not Path(key_file).is_file()):
        return [
            Error(
                "USE_FCM is on but push cannot work.",
                hint=(
                    "Set FIREBASE_PROJECT_ID and FIREBASE_SERVICE_ACCOUNT_FILE, "
                    "or turn USE_FCM off."
                ),
                id="orders.E002",
            )
        ]
    return []
