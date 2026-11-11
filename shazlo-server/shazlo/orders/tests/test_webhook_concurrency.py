"""The webhook under parallel load: a provider that sends the same event several times at once."""

import uuid
from typing import Any

import pytest
from django.test import Client

from shazlo.orders.checkout import order_place
from shazlo.orders.models import Order, OutboxEvent, Payment, WebhookEvent
from shazlo.orders.online import online_payment_start
from shazlo.orders.services import cart_add
from shazlo.orders.tests.fake_razorpay import FakeRazorpay, signature_of, webhook_body
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db(transaction=True)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def send(body: bytes, event_id: str) -> Any:
    def job() -> str:
        response = Client().post(
            "/api/v1/webhooks/razorpay",
            data=body,
            content_type="application/json",
            HTTP_X_RAZORPAY_SIGNATURE=signature_of(body),
            HTTP_X_RAZORPAY_EVENT_ID=event_id,
        )
        assert response.status_code == 200
        return str(response.json()["status"])

    return job


def awaiting_payment() -> tuple[Order, str]:
    user = customer()
    _, variant_id = shop(price=79900)
    cart_add(user, variant_id, 2)
    (order,) = order_place(
        user,
        address_id=AddressFactory.create(user=user).pk,
        payment_method="online",
        idempotency_key=uuid.uuid4().hex,
    )
    intent = online_payment_start([order])
    assert intent is not None
    return Order.objects.get(pk=order.pk), intent.razorpay_order_id


def test_the_same_event_sent_six_times_at_once_is_handled_exactly_once(
    razorpay: FakeRazorpay,
) -> None:
    order, provider_order = awaiting_payment()
    body = webhook_body(
        "payment.captured",
        payment={"id": "pay_1", "order_id": provider_order, "amount": order.total_paise},
    )

    results = in_parallel([send(body, "evt_race") for _ in range(6)])

    assert sorted(results) == ["duplicate"] * 5 + ["processed"], results
    assert WebhookEvent.objects.count() == 1
    assert Payment.objects.filter(status="paid").count() == 1
    assert Order.objects.get(pk=order.pk).version == 2
    assert OutboxEvent.objects.filter(type="payment.captured").count() == 1


def test_two_different_events_for_the_same_payment_at_once_still_record_it_once(
    razorpay: FakeRazorpay,
) -> None:
    order, provider_order = awaiting_payment()
    body = webhook_body(
        "payment.captured",
        payment={"id": "pay_1", "order_id": provider_order, "amount": order.total_paise},
    )

    results = in_parallel([send(body, "evt_a"), send(body, "evt_b")])

    assert results == ["processed", "processed"]  # both fine: the second finds it already paid
    assert Payment.objects.filter(status="paid").count() == 1
    assert Order.objects.get(pk=order.pk).version == 2
    assert OutboxEvent.objects.filter(type="payment.captured").count() == 1
