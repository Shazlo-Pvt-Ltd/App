"""System checks for the orders app: refuse to start in a configuration that cannot work."""

from typing import Any

from django.conf import settings
from django.core.checks import Error, register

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
