"""An admin records the courier and tracking number of an order that is on its way."""

import uuid

import pytest

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Order, OutboxEvent
from shazlo.orders.states import Actor
from shazlo.orders.tests.support import make_serviceable, place_order
from shazlo.orders.transitions import (
    order_cancel_by,
    order_confirm,
    order_deliver,
    order_set_delivery_details,
    order_ship,
)

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def code_of(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


def test_the_courier_of_a_confirmed_order_can_be_recorded() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    updated = order_set_delivery_details(order.pk, "Delhivery", "DL123")
    assert (updated.courier, updated.tracking_ref) == ("Delhivery", "DL123")
    assert updated.status == "confirmed"


def test_it_can_be_corrected_while_the_order_is_shipped() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    order_ship(order.pk, courier="Delhivery", tracking_ref="DL123")
    updated = order_set_delivery_details(order.pk, "Blue Dart", "BD9")
    assert (updated.courier, updated.tracking_ref, updated.status) == (
        "Blue Dart",
        "BD9",
        "shipped",
    )


def test_recording_it_changes_neither_the_version_nor_the_events() -> None:
    """Courier details are not part of what the vendor-admin service is told about an order, so
    they raise no event and must not make the order's version run ahead of its events."""
    order, _ = place_order()
    order_confirm(order.pk)
    version = Order.objects.get(pk=order.pk).version
    events = OutboxEvent.objects.count()
    order_set_delivery_details(order.pk, "Delhivery", "DL123")
    assert Order.objects.get(pk=order.pk).version == version
    assert OutboxEvent.objects.count() == events


def test_the_same_details_twice_are_harmless() -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    order_set_delivery_details(order.pk, "Delhivery", "DL123")
    again = order_set_delivery_details(order.pk, "Delhivery", "DL123")
    assert (again.courier, again.tracking_ref) == ("Delhivery", "DL123")


@pytest.mark.parametrize("stage", ["placed", "delivered", "cancelled"])
def test_details_cannot_be_recorded_outside_confirmed_and_shipped(stage: str) -> None:
    order, _ = place_order()
    if stage in {"delivered"}:
        order_confirm(order.pk)
        order_ship(order.pk)
        order_deliver(order.pk)
    if stage == "cancelled":
        order_cancel_by(order.pk, actor=Actor.VENDOR, reason="out of stock")
    with pytest.raises(ApplicationError) as caught:
        order_set_delivery_details(order.pk, "Delhivery", "DL123")
    assert code_of(caught) == "invalid_transition"


def test_an_unknown_order_is_not_found() -> None:
    with pytest.raises(ApplicationError) as caught:
        order_set_delivery_details(uuid.uuid4(), "Delhivery", "DL123")
    assert code_of(caught) == "not_found"


@pytest.mark.parametrize(("courier", "tracking"), [("c" * 61, "ok"), ("ok", "t" * 81)])
def test_a_value_too_long_for_its_field_is_refused_not_cut_short(
    courier: str, tracking: str
) -> None:
    order, _ = place_order()
    order_confirm(order.pk)
    with pytest.raises(ApplicationError) as caught:
        order_set_delivery_details(order.pk, courier, tracking)
    assert code_of(caught) == "validation_error"
    assert Order.objects.get(pk=order.pk).courier == ""
