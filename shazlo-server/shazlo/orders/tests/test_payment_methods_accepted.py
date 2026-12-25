"""The payment methods the app is offered are exactly the ones checkout accepts at that moment."""

import importlib
import itertools
import sys
from typing import Any

import pytest

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.checkout import payment_method_check, payment_methods_accepted
from shazlo.orders.states import PaymentMethod

# Every combination of the switch and each Razorpay setting checkout's rule depends on.
STATES = list(itertools.product([False, True], repeat=5))


def configure(settings: Any, state: tuple[bool, ...]) -> None:
    switch, use, key_id, key_secret, webhook = state
    settings.ONLINE_PAYMENTS_ENABLED = switch
    settings.USE_RAZORPAY = use
    settings.RAZORPAY_KEY_ID = "rzp_test_key" if key_id else ""
    settings.RAZORPAY_KEY_SECRET = "secret" if key_secret else ""  # noqa: S105 - a fake key
    settings.RAZORPAY_WEBHOOK_SECRET = "whsec" if webhook else ""  # noqa: S105 - a fake key


def accepted_by_checkout(method: PaymentMethod) -> bool:
    try:
        payment_method_check(method)
    except ApplicationError:
        return False
    return True


@pytest.mark.parametrize("state", STATES)
def test_the_offered_methods_are_the_ones_checkout_accepts(
    settings: Any, state: tuple[bool, ...]
) -> None:
    configure(settings, state)
    offered = payment_methods_accepted()
    assert offered == [method for method in PaymentMethod if accepted_by_checkout(method)]


def test_cash_and_upi_on_delivery_are_always_offered(settings: Any) -> None:
    settings.ONLINE_PAYMENTS_ENABLED = False
    assert payment_methods_accepted() == [PaymentMethod.COD, PaymentMethod.UPI_ON_DELIVERY]


def test_online_is_offered_only_when_it_is_switched_on_and_razorpay_is_configured(
    settings: Any,
) -> None:
    configure(settings, (True, True, True, True, True))
    assert PaymentMethod.ONLINE in payment_methods_accepted()
    configure(settings, (True, True, True, True, False))  # on, but a key is missing
    assert PaymentMethod.ONLINE not in payment_methods_accepted()


def test_online_payment_is_off_unless_someone_turns_it_on(monkeypatch: pytest.MonkeyPatch) -> None:
    """The test settings set the switch themselves, so only this looks at the real default."""
    monkeypatch.delenv("ONLINE_PAYMENTS_ENABLED", raising=False)
    monkeypatch.delitem(sys.modules, "config.settings.orders", raising=False)
    assert importlib.import_module("config.settings.orders").ONLINE_PAYMENTS_ENABLED is False
