"""Payments and refunds: cash and UPI collected, money going back."""

import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from django.db import IntegrityError, transaction

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Inventory, Order, OrderStatusEvent, OutboxEvent, Payment, Refund
from shazlo.orders.payments import payment_collect, refund_create, set_payment_status
from shazlo.orders.refunds import refund_issue, refund_process
from shazlo.orders.returns import return_decide, return_request
from shazlo.orders.states import Actor, PaymentStatus, can_move_payment
from shazlo.orders.tests.factories import OrderFactory, PaymentFactory, RefundFactory
from shazlo.orders.tests.support import (
    customer,
    delivered_order,
    make_serviceable,
    place_order,
)
from shazlo.orders.transitions import order_cancel, order_confirm

pytestmark = pytest.mark.django_db

NOW = datetime(2026, 11, 12, 18, 0, tzinfo=UTC)
TOTAL = 159800  # two items at Rs 799


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def code(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


def reload(order: Order) -> Order:
    return Order.objects.get(pk=order.pk)


def paid_order(**kwargs: Any) -> Order:
    """A delivered order whose payment has been collected."""
    order, _ = delivered_order(**kwargs)
    return payment_collect(order.pk, order.total_paise, "R-1", now=NOW)


# --- the payment status only goes forward ---------------------------------------------------


def test_money_only_moves_forward() -> None:
    allowed = {("pending", "paid"), ("pending", "failed"), ("failed", "paid"), ("paid", "refunded")}
    for source in PaymentStatus:
        for target in PaymentStatus:
            assert can_move_payment(source, target) == ((source.value, target.value) in allowed)


@pytest.mark.parametrize(
    ("current", "target"),
    [("paid", "pending"), ("refunded", "paid"), ("refunded", "pending"), ("paid", "failed")],
)
def test_a_payment_status_that_would_go_backwards_is_refused(current: str, target: str) -> None:
    order = OrderFactory.build(payment_status=current)  # not saved: only the rule is tested
    with pytest.raises(ApplicationError) as caught:
        set_payment_status(order, PaymentStatus(target))
    assert caught.value.extra == {"code": "invalid_payment_state", "from": current, "to": target}
    assert order.payment_status == current


def test_asking_for_the_status_it_already_has_is_fine() -> None:
    order = OrderFactory.build(payment_status="paid")
    set_payment_status(order, PaymentStatus.PAID)
    assert order.payment_status == "paid"


# --- collecting cash and UPI on delivery ----------------------------------------------------


@pytest.mark.parametrize("method", ["cod", "upi_on_delivery"])
def test_the_admin_marks_the_payment_collected_after_delivery(method: str) -> None:
    order, _ = delivered_order(method=method)
    assert (order.payment_status, order.version) == ("pending", 4)

    result = payment_collect(order.pk, TOTAL, "UPI-998877", actor_id=uuid.uuid4(), now=NOW)

    assert (result.payment_status, result.version) == ("paid", 5)
    payment = Payment.objects.get()
    assert (payment.method, payment.amount_paise, payment.status) == (method, TOTAL, "paid")
    assert (payment.reference, payment.captured_at, payment.provider) == ("UPI-998877", NOW, "")
    fact = OutboxEvent.objects.get(type="payment.captured")
    assert (fact.aggregate_id, fact.version) == (order.pk, 5)
    assert fact.payload["amount_paise"] == TOTAL
    assert fact.payload["reference"] == "UPI-998877"
    assert fact.payload["payment_status"] == "paid"


def test_the_amount_must_be_exactly_the_order_total() -> None:
    order, _ = delivered_order()
    for wrong in (TOTAL - 1, TOTAL + 1, 0):
        with pytest.raises(ApplicationError) as caught:
            payment_collect(order.pk, wrong)
        assert code(caught) == "amount_mismatch"
        assert caught.value.extra["expected"] == TOTAL
    assert not Payment.objects.exists()
    assert reload(order).payment_status == "pending"


@pytest.mark.parametrize("stage", ["placed", "confirmed", "shipped"])
def test_nothing_is_collected_before_delivery(stage: str) -> None:
    order, _ = place_order()
    if stage != "placed":
        order_confirm(order.pk)
    if stage == "shipped":
        from shazlo.orders.transitions import order_ship

        order_ship(order.pk)
    with pytest.raises(ApplicationError) as caught:
        payment_collect(order.pk, TOTAL)
    assert code(caught) == "not_delivered"
    assert not Payment.objects.exists()


def test_a_cancelled_order_collects_nothing() -> None:
    user = customer()
    order, _ = place_order(user)
    order_cancel(user, order.pk)
    with pytest.raises(ApplicationError) as caught:
        payment_collect(order.pk, TOTAL)
    assert code(caught) == "not_delivered"


def test_an_online_payment_is_recorded_by_the_provider_not_by_hand() -> None:
    order, _ = delivered_order()
    Order.objects.filter(pk=order.pk).update(payment_method="online")
    with pytest.raises(ApplicationError) as caught:
        payment_collect(order.pk, TOTAL)
    assert code(caught) == "online_payment"


def test_collecting_twice_changes_nothing() -> None:
    order, _ = delivered_order()
    first = payment_collect(order.pk, TOTAL, "A", now=NOW)
    again = payment_collect(order.pk, TOTAL, "A", now=NOW)
    assert again.version == first.version
    assert Payment.objects.count() == 1
    assert OutboxEvent.objects.filter(type="payment.captured").count() == 1


def test_a_return_does_not_stop_the_money_being_recorded() -> None:
    user = customer()
    order, _ = delivered_order(user, returnable=True, return_window_days=7)
    (item,) = order.items.all()
    return_request(user, order.pk, [item.pk], "x")
    assert payment_collect(order.pk, TOTAL).payment_status == "paid"


def test_an_unknown_order_and_a_long_reference() -> None:
    with pytest.raises(ApplicationError) as unknown:
        payment_collect(uuid.uuid4(), TOTAL)
    assert code(unknown) == "not_found"
    order, _ = delivered_order()
    with pytest.raises(ApplicationError) as long_ref:
        payment_collect(order.pk, TOTAL, "x" * 81)
    assert code(long_ref) == "validation_error"


# --- asking for a refund --------------------------------------------------------------------


def test_a_full_refund_starts_pending() -> None:
    order = paid_order()
    refund = refund_issue(order.pk, TOTAL, "goodwill")
    assert (refund.status, refund.amount_paise, refund.requested_by) == ("pending", TOTAL, "admin")
    assert refund.reason == "goodwill"
    assert refund.payment.order_id == order.pk


def test_refunds_add_up_but_never_beyond_what_was_paid() -> None:
    order = paid_order()
    refund_issue(order.pk, 100000, "part one")
    refund_issue(order.pk, 59800, "part two, the rest")
    with pytest.raises(ApplicationError) as caught:
        refund_issue(order.pk, 1, "one paisa too many")
    assert code(caught) == "refund_too_large"
    assert caught.value.extra["refundable"] == 0
    assert Refund.objects.count() == 2


def test_the_refundable_amount_is_reported() -> None:
    order = paid_order()
    refund_issue(order.pk, 100000, "part")
    with pytest.raises(ApplicationError) as caught:
        refund_issue(order.pk, 80000, "too much")
    assert caught.value.extra["refundable"] == TOTAL - 100000


@pytest.mark.parametrize("amount", [0, -5])
def test_a_refund_must_be_more_than_zero(amount: int) -> None:
    order = paid_order()
    with pytest.raises(ApplicationError) as caught:
        refund_issue(order.pk, amount, "x")
    assert code(caught) == "validation_error"


def test_an_unpaid_order_has_nothing_to_refund() -> None:
    order, _ = delivered_order()
    with pytest.raises(ApplicationError) as caught:
        refund_issue(order.pk, 100, "x")
    assert code(caught) == "nothing_to_refund"


def test_an_unknown_order_or_refund_is_not_found() -> None:
    with pytest.raises(ApplicationError) as order:
        refund_issue(uuid.uuid4(), 100, "x")
    assert code(order) == "not_found"
    with pytest.raises(ApplicationError) as refund:
        refund_process(uuid.uuid4())
    assert code(refund) == "not_found"


def test_a_failed_refund_does_not_count_against_what_can_be_refunded() -> None:
    order = paid_order()
    failed = refund_issue(order.pk, TOTAL, "first try")
    Refund.objects.filter(pk=failed.pk).update(status="failed")
    assert refund_issue(order.pk, TOTAL, "second try").status == "pending"


# --- finishing a refund ---------------------------------------------------------------------


def test_a_partial_refund_leaves_the_payment_paid() -> None:
    order = paid_order()
    refund = refund_issue(order.pk, 50000, "damaged item")

    done = refund_process(refund.pk, reference="UPI-REF-1", now=NOW)

    assert (done.status, done.processed_at, done.reference) == ("processed", NOW, "UPI-REF-1")
    assert reload(order).payment_status == "paid"
    assert Payment.objects.get().status == "paid"
    fact = OutboxEvent.objects.get(type="payment.refunded")
    assert fact.payload["amount_paise"] == 50000
    assert fact.payload["refund_id"] == str(refund.pk)


def test_refunding_everything_marks_the_payment_and_the_order_refunded() -> None:
    order = paid_order()
    refund_process(refund_issue(order.pk, 100000, "a").pk)
    assert reload(order).payment_status == "paid"
    refund_process(refund_issue(order.pk, 59800, "b").pk)
    assert reload(order).payment_status == "refunded"
    assert Payment.objects.get().status == "refunded"


def test_finishing_a_refund_twice_changes_nothing() -> None:
    order = paid_order()
    refund = refund_issue(order.pk, TOTAL, "x")
    refund_process(refund.pk)
    version = reload(order).version
    refund_process(refund.pk)
    assert reload(order).version == version
    assert OutboxEvent.objects.filter(type="payment.refunded").count() == 1


def test_a_failed_refund_cannot_be_finished() -> None:
    order = paid_order()
    refund = refund_issue(order.pk, 100, "x")
    Refund.objects.filter(pk=refund.pk).update(status="failed")
    with pytest.raises(ApplicationError) as caught:
        refund_process(refund.pk)
    assert code(caught) == "refund_not_pending"


def test_an_approved_return_ends_in_refunded_when_the_money_goes_back() -> None:
    user = customer()
    order, _ = delivered_order(user, returnable=True, return_window_days=7)
    payment_collect(order.pk, TOTAL, "cash")
    (item,) = order.items.all()
    return_request(user, order.pk, [item.pk], "wrong size")
    request = order.returns.get()
    assert return_decide(request.pk, approve=True).status == "returned"

    refund = refund_issue(order.pk, TOTAL, "return approved")
    refund_process(refund.pk, reference="cash back")

    final = reload(order)
    assert final.status == "refunded"
    assert final.payment_status == "refunded"
    last = OrderStatusEvent.objects.filter(order=order).last()
    assert last is not None
    assert (last.from_status, last.to_status) == ("returned", "refunded")


def test_a_refund_smaller_than_the_returned_goods_does_not_close_the_return() -> None:
    user = customer()
    order, _ = delivered_order(user, returnable=True, return_window_days=7)  # goods: Rs 1598
    payment_collect(order.pk, TOTAL)
    (item,) = order.items.all()
    return_request(user, order.pk, [item.pk], "x")
    return_decide(order.returns.get().pk, approve=True)

    refund_process(refund_issue(order.pk, 100000, "part of the goods").pk)
    assert reload(order).status == "returned"  # Rs 598 of the goods are still owed

    refund_process(refund_issue(order.pk, 59800, "the rest").pk)
    final = reload(order)
    assert (final.status, final.payment_status) == ("refunded", "refunded")


def test_refunding_the_goods_but_not_the_delivery_fee_completes_the_return(
    settings: Any,
) -> None:
    settings.ORDER_DELIVERY_FEE_PAISE = 4900
    user = customer()
    order, _ = delivered_order(user, returnable=True, return_window_days=7)
    payment_collect(order.pk, order.total_paise)  # goods 159800 + fee 4900
    (item,) = order.items.all()
    return_request(user, order.pk, [item.pk], "x")
    return_decide(order.returns.get().pk, approve=True)

    refund_process(refund_issue(order.pk, 159800, "the goods, not the fee").pk)

    final = reload(order)
    assert final.status == "refunded"
    assert final.payment_status == "paid"  # the delivery fee was kept


# --- cancelling an order that was already paid ----------------------------------------------


def paid_online(user: Any = None) -> tuple[Order, uuid.UUID]:
    """A placed order whose online payment has been captured (as the webhook will record it)."""
    order, variant_id = place_order(user, method="cod")
    Order.objects.filter(pk=order.pk).update(payment_method="online", payment_status="paid")
    order = reload(order)
    PaymentFactory.create(order=order, method="online", amount_paise=order.total_paise)
    return order, variant_id


def test_cancelling_a_paid_order_asks_for_all_the_money_back_and_frees_the_stock() -> None:
    user = customer()
    order, variant_id = paid_online(user)

    cancelled = order_cancel(user, order.pk, "changed my mind")

    assert cancelled.status == "cancelled"
    refund = Refund.objects.get()
    assert (refund.order_id, refund.amount_paise, refund.status) == (order.pk, TOTAL, "pending")
    assert (refund.requested_by, refund.reason) == ("system", "The order was cancelled")
    assert Inventory.objects.get(pk=variant_id).reserved == 0


def test_finishing_that_refund_marks_the_order_refunded_but_it_stays_cancelled() -> None:
    user = customer()
    order, _ = paid_online(user)
    order_cancel(user, order.pk)
    refund_process(Refund.objects.get().pk)
    final = reload(order)
    assert (final.status, final.payment_status) == ("cancelled", "refunded")


def test_cancelling_an_unpaid_order_creates_no_refund() -> None:
    user = customer()
    order, _ = place_order(user)
    order_cancel(user, order.pk)
    assert not Refund.objects.exists()


def test_cancelling_twice_does_not_ask_for_the_money_twice() -> None:
    user = customer()
    order, _ = paid_online(user)
    order_cancel(user, order.pk)
    order_cancel(user, order.pk)
    assert Refund.objects.count() == 1


def test_a_failed_refund_request_rolls_the_cancellation_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = customer()
    order, variant_id = paid_online(user)

    def boom(*args: object, **kwargs: object) -> None:
        raise RuntimeError("the refund cannot be created")

    monkeypatch.setattr("shazlo.orders.transitions.refund_for_cancelled_order", boom)
    with pytest.raises(RuntimeError):
        order_cancel(user, order.pk)
    assert reload(order).status == "placed"  # not cancelled without its refund
    assert Inventory.objects.get(pk=variant_id).reserved == 2


# --- the tables refuse nonsense -------------------------------------------------------------


def refused(make: Any) -> None:
    with pytest.raises(IntegrityError), transaction.atomic():
        make()


def test_an_order_has_only_one_paid_payment() -> None:
    order = OrderFactory.create()
    PaymentFactory.create(order=order)
    refused(lambda: PaymentFactory.create(order=order, status="paid"))
    PaymentFactory.create(order=order, status="failed")  # other statuses may repeat


def test_a_provider_payment_id_is_used_once_per_order() -> None:
    order = OrderFactory.create()
    PaymentFactory.create(order=order, status="failed", provider_payment_id="pay_1")
    refused(
        lambda: PaymentFactory.create(order=order, status="failed", provider_payment_id="pay_1")
    )
    PaymentFactory.create(order=OrderFactory.create(), provider_payment_id="pay_1")  # another order


def test_a_paid_payment_must_say_when() -> None:
    refused(lambda: PaymentFactory.create(captured_at=None))


def test_refund_rows_are_checked() -> None:
    payment = PaymentFactory.create()
    refused(lambda: RefundFactory.create(payment=payment, amount_paise=0))
    refused(lambda: RefundFactory.create(payment=payment, status="nonsense"))
    refused(lambda: RefundFactory.create(payment=payment, status="processed", processed_at=None))
    RefundFactory.create(payment=payment, provider_refund_id="rfnd_1")
    refused(lambda: RefundFactory.create(payment=payment, provider_refund_id="rfnd_1"))


def test_refund_create_needs_a_locked_order_but_checks_the_amount_itself() -> None:
    order = paid_order()
    with transaction.atomic():
        locked = Order.objects.select_for_update().get(pk=order.pk)
        with pytest.raises(ApplicationError) as caught:
            refund_create(locked, TOTAL + 1, "x", actor=Actor.ADMIN)
    assert code(caught) == "refund_too_large"
