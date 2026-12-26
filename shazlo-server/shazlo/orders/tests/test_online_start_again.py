"""Online payment that could not be started, or has to be started again (#171)."""

import logging
from datetime import timedelta
from typing import Any

import pytest
from django.utils import timezone

from shazlo.catalog.models import CatalogItem
from shazlo.core.exceptions import ApplicationError
from shazlo.integrations.razorpay import ProviderPayment
from shazlo.orders import timers
from shazlo.orders.checkout import order_place
from shazlo.orders.models import CartItem, Inventory, Order, OutboxEvent, Payment, Refund
from shazlo.orders.online import (
    PaymentIntentData,
    online_payment_start,
    payment_captured,
    payment_failed,
    refunds_failed,
)
from shazlo.orders.refunds import (
    refund_fail,
    refund_issue,
    refund_process,
    refund_second_payment_again,
)
from shazlo.orders.services import cart_add
from shazlo.orders.tests.fake_razorpay import FakeRazorpay
from shazlo.orders.tests.support import customer, make_serviceable, shop
from shazlo.orders.transitions import order_cancel
from shazlo.users.models import User
from shazlo.users.tests.factories import AddressFactory

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def checkout(user: User, *prices: int, quantity: int = 1, key: str = "k") -> list[Order]:
    """An online checkout with one shop per price. Returns the orders in the order of the prices."""
    for price in prices:
        cart_add(user, shop(price=price, stock=20)[1], quantity)
    orders = order_place(
        user,
        address_id=AddressFactory.create(user=user).pk,
        payment_method="online",
        idempotency_key=key,
    )
    return sorted(orders, key=lambda order: prices.index(order.total_paise // quantity))


def bag(user: User) -> dict[Any, int]:
    return dict(CartItem.objects.filter(cart__user=user).values_list("variant_id", "quantity"))


def reload(order: Order) -> Order:
    return Order.objects.get(pk=order.pk)


def start(orders: list[Order]) -> PaymentIntentData:
    intent = online_payment_start([reload(order) for order in orders])
    assert intent is not None
    return intent


def start_refused(orders: list[Order]) -> None:
    with pytest.raises(ApplicationError) as caught:
        online_payment_start([reload(order) for order in orders])
    assert caught.value.extra["code"] == "payment_unavailable"


# --- the bag comes back ------------------------------------------------------------------------


@pytest.mark.parametrize("failure", ["down", "refuse_orders"])
def test_the_bag_comes_back_when_the_payment_cannot_be_started(
    razorpay: FakeRazorpay, failure: str
) -> None:
    user = customer()
    orders = checkout(user, 79900, 49900, quantity=3)
    bought = {item.variant_id: 3 for order in orders for item in order.items.all()}
    assert bag(user) == {}
    setattr(razorpay, failure, True)

    start_refused(orders)

    assert bag(user) == bought
    assert {reload(order).status for order in orders} == {"cancelled"}
    assert not Inventory.objects.exclude(reserved=0).exists()

    setattr(razorpay, failure, False)  # and it can be bought after all
    again = order_place(
        user,
        address_id=AddressFactory.create(user=user).pk,
        payment_method="online",
        idempotency_key="k2",
    )
    assert start(again).amount_paise == sum(order.total_paise for order in orders)


def test_the_same_checkout_sent_again_says_the_payment_could_not_be_started(
    razorpay: FakeRazorpay,
) -> None:
    """It used to return the cancelled orders as if they had been placed. The bag is filled once."""
    user = customer()
    orders = checkout(user, 79900, quantity=2)
    razorpay.down = True
    start_refused(orders)
    razorpay.down = False
    before = bag(user)

    start_refused(orders)

    assert bag(user) == before
    assert razorpay.orders == []


def test_what_was_added_to_the_bag_meanwhile_is_kept(razorpay: FakeRazorpay) -> None:
    user = customer()
    orders = checkout(user, 79900, 49900, quantity=15)
    both = [order.items.get().variant_id for order in orders]
    _, other = shop()
    cart_add(user, other, 1)
    cart_add(user, both[0], 10)
    razorpay.down = True

    start_refused(orders)

    assert bag(user) == {other: 1, both[0]: 20, both[1]: 15}  # 20 of one item is the most


def test_a_product_that_is_gone_is_left_out_of_the_bag(razorpay: FakeRazorpay) -> None:
    user = customer()
    gone, stays = checkout(user, 79900, 49900)
    CatalogItem.objects.filter(pk=gone.items.get().product_id).delete()
    razorpay.down = True

    start_refused([gone, stays])

    assert bag(user) == {stays.items.get().variant_id: 1}
    assert reload(gone).status == "cancelled"


def test_an_order_the_customer_cancelled_themselves_does_not_fill_the_bag(
    razorpay: FakeRazorpay,
) -> None:
    user = customer()
    orders = checkout(user, 79900)
    order_cancel(user, orders[0].pk)
    razorpay.down = True
    assert online_payment_start([reload(orders[0])]) is None  # nothing to pay, nothing to say
    assert bag(user) == {}


def test_the_bag_of_a_deleted_account_is_not_filled(razorpay: FakeRazorpay) -> None:
    user = customer()
    orders = checkout(user, 79900)
    User.objects.filter(pk=user.pk).update(deleted_at=timezone.now(), is_active=False)
    razorpay.down = True
    start_refused(orders)
    assert bag(user) == {}
    assert reload(orders[0]).status == "cancelled"


# --- paying for the rest of a checkout ---------------------------------------------------------


def test_after_cancelling_one_order_the_other_can_still_be_paid(razorpay: FakeRazorpay) -> None:
    user = customer()
    dropped, kept = checkout(user, 79900, 49900)
    both = start([dropped, kept])
    order_cancel(user, dropped.pk)

    rest = start([dropped, kept])

    assert rest.amount_paise == 49900
    assert rest.razorpay_order_id != both.razorpay_order_id
    assert [made["amount"] for made in razorpay.orders] == [129800, 49900]
    assert razorpay.orders[1]["notes"]["orders"] == kept.number
    receipts = [made["receipt"] for made in razorpay.orders]
    assert len(set(receipts)) == 2 and all(len(receipt) <= 40 for receipt in receipts)
    assert start([dropped, kept]) == rest  # asking again makes no third one
    assert len(razorpay.orders) == 2

    assert payment_captured(rest.razorpay_order_id, "pay_1", 49900, {}) == "processed"
    assert (reload(kept).payment_status, reload(dropped).payment_status) == ("paid", "pending")
    assert online_payment_start([reload(dropped), reload(kept)]) is None


def test_cancelling_before_any_payment_was_started_pays_only_for_the_rest(
    razorpay: FakeRazorpay,
) -> None:
    user = customer()
    dropped, kept = checkout(user, 79900, 49900)
    order_cancel(user, dropped.pk)
    assert start([dropped, kept]).amount_paise == 49900
    assert [made["amount"] for made in razorpay.orders] == [49900]


def test_a_payment_already_made_for_both_is_found_before_asking_for_another(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    """The customer paid for both, then cancelled one before Razorpay's message arrived."""
    user = customer()
    dropped, kept = checkout(user, 79900, 49900)
    both = start([dropped, kept])
    order_cancel(user, dropped.pk)
    razorpay.payments[both.razorpay_order_id] = [
        ProviderPayment("pay_1", both.razorpay_order_id, 129800, "captured")
    ]

    with django_capture_on_commit_callbacks(execute=True):
        assert online_payment_start([reload(dropped), reload(kept)]) is None

    assert len(razorpay.orders) == 1
    assert reload(kept).payment_status == "paid"
    assert [sent["amount"] for sent in razorpay.refunds] == [79900]  # the cancelled one


def test_if_razorpay_cannot_be_asked_the_rest_of_the_checkout_waits(
    razorpay: FakeRazorpay,
) -> None:
    """The first payment window may still be open, and money may arrive on it: the order is left
    for the timer, which cancels it only once Razorpay says it was not paid."""
    user = customer()
    dropped, kept = checkout(user, 79900, 49900)
    start([dropped, kept])
    order_cancel(user, dropped.pk)
    razorpay.down = True

    start_refused([dropped, kept])

    assert reload(kept).status == "placed"
    assert bag(user) == {}
    razorpay.down = False
    assert start([dropped, kept]).amount_paise == 49900


def test_the_first_payment_window_still_works_after_the_second_was_opened(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    user = customer()
    dropped, kept = checkout(user, 79900, 49900)
    both = start([dropped, kept])
    order_cancel(user, dropped.pk)
    start([dropped, kept])

    with django_capture_on_commit_callbacks(execute=True):
        payment_captured(both.razorpay_order_id, "pay_1", 129800, {})

    assert reload(kept).payment_status == "paid"
    assert [(sent["payment_id"], sent["amount"]) for sent in razorpay.refunds] == [("pay_1", 79900)]


@pytest.mark.parametrize("first", ["both", "rest"])
def test_money_that_arrives_on_both_payments_goes_back_once(
    razorpay: FakeRazorpay,
    caplog: pytest.LogCaptureFixture,
    django_capture_on_commit_callbacks: Any,
    first: str,
) -> None:
    """Two windows open on two phones. The order is paid once; the second payment is returned in
    full, and the order stays paid."""
    razorpay.refund_status = "processed"
    user = customer()
    dropped, kept = checkout(user, 79900, 49900)
    both = start([dropped, kept])
    order_cancel(user, dropped.pk)
    rest = start([dropped, kept])
    arrives = [(both, "pay_both", 129800), (rest, "pay_rest", 49900)]
    if first == "rest":
        arrives.reverse()

    with caplog.at_level(logging.ERROR), django_capture_on_commit_callbacks(execute=True):
        for intent, payment_id, amount in arrives * 2:  # and each message comes twice
            outcome = payment_captured(intent.razorpay_order_id, payment_id, amount, {})
            assert outcome == "processed"

    after = reload(kept)
    assert (after.status, after.payment_status) == ("placed", "paid")
    assert any("paid twice" in record.getMessage() for record in caplog.records)
    second = arrives[1][1]
    sent = sorted((refund["payment_id"], refund["amount"]) for refund in razorpay.refunds)
    assert sent == sorted([("pay_both", 79900), (second, 49900)])
    assert set(Refund.objects.values_list("status", flat=True)) == {"processed"}
    kept_paid = Payment.objects.get(order=kept, status="paid")
    assert kept_paid.provider_payment_id == arrives[0][1]
    assert OutboxEvent.objects.filter(aggregate_id=kept.pk, type="payment.captured").count() == 1


def test_a_second_payment_sent_back_is_not_the_refund_of_a_return(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    """Returned goods are paid back from the payment that counts. The second payment's refund,
    as large as the goods, must not close the return."""
    user = customer()
    dropped, kept = checkout(user, 79900, 49900)
    both = start([dropped, kept])
    order_cancel(user, dropped.pk)
    rest = start([dropped, kept])
    payment_captured(rest.razorpay_order_id, "pay_rest", 49900, {})
    payment_captured(both.razorpay_order_id, "pay_both", 129800, {})
    second = Refund.objects.get(order=kept)
    item = kept.items.get()
    asked = kept.returns.create(
        reason="x", status="approved", requested_by=user, resolved_at=timezone.now()
    )
    asked.items.create(order_item=item, quantity=item.quantity)
    Order.objects.filter(pk=kept.pk).update(status="returned")

    refund_process(second.pk, provider_refund_id="rfnd_second")

    after = reload(kept)
    assert (after.status, after.payment_status) == ("returned", "paid")
    events = OutboxEvent.objects.filter(aggregate_id=kept.pk, type="payment.refunded")
    assert not events.exists()  # vendor-admin never heard of the second payment
    refund = refund_issue(kept.pk, 49900, "returned")
    refund_process(refund.pk, provider_refund_id="rfnd_goods")
    after = reload(kept)
    assert (after.status, after.payment_status) == ("refunded", "refunded")
    assert events.count() == 1


def test_the_unpaid_timer_asks_about_every_payment_of_an_order(razorpay: FakeRazorpay) -> None:
    """The money may be on the first payment or on the second."""
    now = timezone.now() + timedelta(minutes=20)
    for paid_on in (0, 1):
        user = customer()
        dropped, kept = checkout(user, 79900, 49900, key=f"k{paid_on}")
        windows = [start([dropped, kept])]
        order_cancel(user, dropped.pk)
        windows.append(start([dropped, kept]))
        paid = windows[paid_on]
        razorpay.payments[paid.razorpay_order_id] = [
            ProviderPayment(f"pay_{paid_on}", paid.razorpay_order_id, paid.amount_paise, "captured")
        ]
        assert timers.cancel_unpaid_online(now) == 0
        assert (reload(kept).status, reload(kept).payment_status) == ("placed", "paid")


def test_a_failed_attempt_on_the_first_payment_does_not_stop_the_second(
    razorpay: FakeRazorpay,
) -> None:
    user = customer()
    dropped, kept = checkout(user, 79900, 49900)
    both = start([dropped, kept])
    order_cancel(user, dropped.pk)
    rest = start([dropped, kept])
    payment_failed(both.razorpay_order_id, {"id": "pay_x"})
    assert start([dropped, kept]) == rest
    assert payment_captured(rest.razorpay_order_id, "pay_1", 49900, {}) == "processed"
    assert reload(kept).payment_status == "paid"


def test_a_second_payments_failed_refund_is_sent_again_from_that_payment(
    razorpay: FakeRazorpay, django_capture_on_commit_callbacks: Any
) -> None:
    """A replacement taken from the payment that counts would refund the order itself and leave
    the customer charged twice."""
    user = customer()
    dropped, kept = checkout(user, 79900, 49900)
    both = start([dropped, kept])
    order_cancel(user, dropped.pk)
    rest = start([dropped, kept])
    payment_captured(rest.razorpay_order_id, "pay_rest", 49900, {})
    payment_captured(both.razorpay_order_id, "pay_both", 129800, {})
    failed = Refund.objects.get(order=kept)
    refund_fail(failed.pk)

    with pytest.raises(ApplicationError) as refused:
        refund_issue(kept.pk, 49900, "replacement")
    assert refused.value.extra["code"] == "second_payment_refund_failed"

    again = refund_second_payment_again(failed.pk)

    assert (again.payment_id, again.amount_paise) == (failed.payment_id, 49900)
    assert refunds_failed().filter(order=kept).count() == 0
    with pytest.raises(ApplicationError):
        refund_second_payment_again(failed.pk)  # once
    refund_process(again.pk, provider_refund_id="rfnd_again")
    after = reload(kept)
    assert (after.status, after.payment_status) == ("placed", "paid")
    assert refund_issue(kept.pk, 100, "goodwill").payment_id != failed.payment_id
