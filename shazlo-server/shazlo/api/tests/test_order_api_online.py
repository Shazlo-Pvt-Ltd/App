"""orderPlace with ONLINE: the payment intent the app opens Razorpay's checkout with."""

from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of, make_customer
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.orders.models import Inventory, Order, Payment
from shazlo.orders.services import cart_add
from shazlo.orders.tests.fake_razorpay import KEY_ID, FakeRazorpay
from shazlo.orders.tests.support import make_serviceable, shop
from shazlo.users.models import User, UserProfile
from shazlo.users.tests.factories import AddressFactory

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

PLACE = """
mutation ($input: OrderPlaceInput!, $key: String!) {
  orderPlace(input: $input, idempotencyKey: $key) {
    payment { provider razorpayOrderId amountPaise keyId }
    orders { id status paymentMethod paymentStatus totalPaise placedAt paymentDueAt }
  }
}
"""

START = """mutation ($input: CheckoutStartInput!, $key: String!) {
  checkoutStart(input: $input, idempotencyKey: $key) { id status } }"""
CONFIRM = """mutation ($id: UUID!) {
  checkoutConfirm(attemptId: $id) { attempt { status } payment { razorpayOrderId } } }"""


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    user, token = make_customer(firebase, "Asha")
    UserProfile.objects.create(user=user)
    return user, token


def place(graphql: GraphQL, user: User, token: str, method: str, key: str = "k1") -> dict[str, Any]:
    address = AddressFactory.create(user=user)
    data = {"addressId": str(address.pk), "paymentMethod": method}
    return graphql(PLACE, {"input": data, "key": key}, token=token)


def test_an_online_order_comes_back_with_what_the_app_needs_to_pay(
    graphql: GraphQL, asha: tuple[User, str], razorpay: FakeRazorpay
) -> None:
    _, variant_id = shop(price=79900)
    cart_add(asha[0], variant_id, 2)

    body = place(graphql, *asha, "ONLINE")

    assert "errors" not in body, body
    payload = body["data"]["orderPlace"]
    (order,) = payload["orders"]
    assert (order["status"], order["paymentMethod"], order["paymentStatus"]) == (
        "PLACED",
        "ONLINE",
        "PENDING",
    )
    assert order["paymentDueAt"] is not None  # there is a deadline to pay by
    (made,) = razorpay.orders
    assert payload["payment"] == {
        "provider": "razorpay",
        "razorpayOrderId": made["id"],
        "amountPaise": 159800,
        "keyId": KEY_ID,
    }
    assert Payment.objects.get().status == "pending"


def test_a_cash_order_has_no_payment_intent(
    graphql: GraphQL, asha: tuple[User, str], razorpay: FakeRazorpay
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    body = place(graphql, *asha, "COD")
    assert body["data"]["orderPlace"]["payment"] is None
    assert body["data"]["orderPlace"]["orders"][0]["paymentDueAt"] is None
    assert razorpay.orders == []


def test_retrying_returns_the_same_intent_without_a_second_razorpay_order(
    graphql: GraphQL, asha: tuple[User, str], razorpay: FakeRazorpay
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    first = place(graphql, *asha, "ONLINE", key="same")["data"]["orderPlace"]
    again = place(graphql, *asha, "ONLINE", key="same")["data"]["orderPlace"]
    assert again["payment"] == first["payment"]
    assert [o["id"] for o in again["orders"]] == [o["id"] for o in first["orders"]]
    assert len(razorpay.orders) == 1
    assert Order.objects.count() == 1


def test_when_razorpay_is_down_the_person_is_told_and_nothing_is_left_held(
    graphql: GraphQL, asha: tuple[User, str], razorpay: FakeRazorpay
) -> None:
    _, variant_id = shop(stock=5)
    cart_add(asha[0], variant_id, 2)
    razorpay.down = True

    body = place(graphql, *asha, "ONLINE")

    assert code_of(body) == "payment_unavailable"
    assert Order.objects.get().status == "cancelled"
    assert Inventory.objects.get(pk=variant_id).reserved == 0


def test_the_bag_is_back_and_a_retry_with_the_same_key_says_so(
    graphql: GraphQL, asha: tuple[User, str], razorpay: FakeRazorpay
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 2)
    razorpay.down = True
    assert code_of(place(graphql, *asha, "ONLINE", key="same")) == "payment_unavailable"
    razorpay.down = False

    assert code_of(place(graphql, *asha, "ONLINE", key="same")) == "payment_unavailable"

    cart = graphql("{ cart { lines { variant { id } quantity } } }", token=asha[1])
    assert cart["data"]["cart"]["lines"] == [
        {"variant": {"id": str(variant_id)}, "quantity": 2}
    ]
    again = place(graphql, *asha, "ONLINE", key="another")["data"]["orderPlace"]
    assert again["payment"]["amountPaise"] == again["orders"][0]["totalPaise"]


def test_a_checkout_attempt_whose_payment_cannot_start_gives_the_bag_back(
    graphql: GraphQL, asha: tuple[User, str], razorpay: FakeRazorpay
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    data = {"addressId": str(AddressFactory.create(user=asha[0]).pk), "paymentMethod": "ONLINE"}
    started = graphql(START, {"input": data, "key": "s1"}, token=asha[1])
    attempt = {"id": started["data"]["checkoutStart"]["id"]}
    razorpay.down = True

    for _ in range(2):  # the retry says the same
        assert code_of(graphql(CONFIRM, attempt, token=asha[1])) == "payment_unavailable"

    assert Order.objects.get().status == "cancelled"
    razorpay.down = False
    started = graphql(START, {"input": data, "key": "s2"}, token=asha[1])
    attempt = {"id": started["data"]["checkoutStart"]["id"]}
    paid = graphql(CONFIRM, attempt, token=asha[1])["data"]["checkoutConfirm"]
    assert paid["payment"]["razorpayOrderId"] == razorpay.orders[0]["id"]


def test_cancelling_one_of_two_orders_leaves_the_other_payable(
    graphql: GraphQL, asha: tuple[User, str], razorpay: FakeRazorpay
) -> None:
    for price in (79900, 49900):
        cart_add(asha[0], shop(price=price)[1], 1)
    first = place(graphql, *asha, "ONLINE", key="same")["data"]["orderPlace"]
    dropped = next(o for o in first["orders"] if o["totalPaise"] == 79900)
    cancel = "mutation ($id: UUID!) { orderCancel(id: $id) { status } }"
    assert "errors" not in graphql(cancel, {"id": dropped["id"]}, token=asha[1])

    again = place(graphql, *asha, "ONLINE", key="same")["data"]["orderPlace"]

    assert (first["payment"]["amountPaise"], again["payment"]["amountPaise"]) == (129800, 49900)
    assert {o["id"]: o["status"] for o in again["orders"]} == {
        o["id"]: "CANCELLED" if o is dropped else "PLACED" for o in first["orders"]
    }


def test_online_is_refused_while_the_switch_is_off(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    body = place(graphql, *asha, "ONLINE")
    assert code_of(body) == "online_payments_disabled"
    assert not Order.objects.exists()
