"""Money under parallel load: collecting twice, asking for too much refund, finishing twice."""

from typing import Any

import pytest

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Order, OutboxEvent, Payment, Refund
from shazlo.orders.payments import payment_collect
from shazlo.orders.refunds import refund_issue, refund_process
from shazlo.orders.tests.parallel import in_parallel
from shazlo.orders.tests.support import delivered_order, make_serviceable

pytestmark = pytest.mark.django_db(transaction=True)

TOTAL = 159800


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def collect_job(order: Order) -> Any:
    return lambda: payment_collect(order.pk, TOTAL, "R")


def test_two_admins_collecting_at_once_record_the_payment_once() -> None:
    order, _ = delivered_order()

    results = in_parallel([collect_job(order) for _ in range(6)])

    assert all(isinstance(r, Order) for r in results), results
    assert Payment.objects.filter(order=order, status="paid").count() == 1
    assert Order.objects.get(pk=order.pk).version == 5  # bumped once, not six times
    assert OutboxEvent.objects.filter(type="payment.captured").count() == 1


def test_refund_requests_that_together_ask_for_too_much_cannot_both_succeed() -> None:
    order, _ = delivered_order()
    payment_collect(order.pk, TOTAL)

    # Each asks for 60% of what was paid: either alone is fine, both together are not.
    results = in_parallel(
        [lambda: refund_issue(order.pk, 95880, "a"), lambda: refund_issue(order.pk, 95880, "b")]
    )

    assert sum(isinstance(r, Refund) for r in results) == 1, results
    losers = [r for r in results if not isinstance(r, Refund)]
    assert len(losers) == 1
    assert isinstance(losers[0], ApplicationError)
    assert losers[0].extra["code"] == "refund_too_large"
    assert Refund.objects.count() == 1


def test_finishing_the_same_refund_from_several_places_at_once_happens_once() -> None:
    order, _ = delivered_order()
    payment_collect(order.pk, TOTAL)
    refund = refund_issue(order.pk, TOTAL, "x")

    results = in_parallel([lambda: refund_process(refund.pk, reference="r") for _ in range(6)])

    assert all(isinstance(r, Refund) for r in results), results
    assert OutboxEvent.objects.filter(type="payment.refunded").count() == 1
    final = Order.objects.get(pk=order.pk)
    assert final.payment_status == "refunded"
    assert final.version == 6  # 4 after delivery, 5 when collected, 6 when the refund finished


def test_a_refund_finishing_while_another_is_asked_for_keeps_the_total_straight() -> None:
    order, _ = delivered_order()
    payment_collect(order.pk, TOTAL)
    first = refund_issue(order.pk, 100000, "first")

    results = in_parallel(
        [lambda: refund_process(first.pk), lambda: refund_issue(order.pk, 59800, "rest")]
    )

    assert not any(isinstance(r, BaseException) for r in results), results
    assert Refund.objects.count() == 2
    assert sum(r.amount_paise for r in Refund.objects.all()) == TOTAL  # never more than was paid
