"""Checkout attempts in GraphQL (ADR 0006): checkoutStart, checkoutConfirm, checkoutCancel and
the two lookups, as the app calls them."""

import uuid
from typing import Any

import pytest

from conftest import GraphQL
from shazlo.api.checkout_graphql import CHECKOUT_PER_USER, AttemptReasonType, AttemptStatusType
from shazlo.auth.tests.customers import code_of, make_customer, make_guest
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.feed.models import SwipeEvent
from shazlo.orders.attempt_rules import AttemptReason, AttemptStatus
from shazlo.orders.models import CheckoutAttempt, Order
from shazlo.orders.services import cart_add
from shazlo.orders.tests.fake_razorpay import KEY_ID, FakeRazorpay
from shazlo.orders.tests.support import make_serviceable, shop
from shazlo.users.models import Address, User, UserProfile
from shazlo.users.tests.factories import AddressFactory

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

ATTEMPT = """
  id status reason reasonExtra expiresAt paymentMethod totalPaise note
  lines { productId variantId title size color imageUrl quantity unitPricePaise lineTotalPaise }
  groups { vendor { id name } subtotalPaise deliveryFeePaise totalPaise }
  deliveryAddress { recipientName phone line1 line2 landmark city state pincode }
  orders { id status totalPaise }
"""
START = f"""
mutation ($input: CheckoutStartInput!, $key: String!) {{
  checkoutStart(input: $input, idempotencyKey: $key) {{ {ATTEMPT} }}
}}
"""
CONFIRM = f"""
mutation ($id: UUID!) {{
  checkoutConfirm(attemptId: $id) {{
    attempt {{ {ATTEMPT} }}
    payment {{ provider razorpayOrderId amountPaise keyId }}
  }}
}}
"""
CANCEL = f"mutation ($id: UUID!) {{ checkoutCancel(attemptId: $id) {{ {ATTEMPT} }} }}"
BY_ID = f"query ($id: UUID!) {{ checkoutAttempt(id: $id) {{ {ATTEMPT} }} }}"
BY_KEY = f"query ($key: String!) {{ checkoutAttemptByKey(idempotencyKey: $key) {{ {ATTEMPT} }} }}"


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    user, token = make_customer(firebase, "Asha")
    UserProfile.objects.create(user=user)
    return user, token


@pytest.fixture
def address(asha: tuple[User, str]) -> Address:
    return AddressFactory.create(user=asha[0])


def start(
    graphql: GraphQL, token: str, address: Address, key: str = "k1", method: str = "COD"
) -> dict[str, Any]:
    data = {"addressId": str(address.pk), "paymentMethod": method, "note": "Ring twice"}
    return graphql(START, {"input": data, "key": key}, token=token)


def started(graphql: GraphQL, token: str, address: Address, **kwargs: Any) -> dict[str, Any]:
    body = start(graphql, token, address, **kwargs)
    assert "errors" not in body, body
    return dict(body["data"]["checkoutStart"])


def test_the_graphql_enums_have_exactly_the_values_the_rules_have() -> None:
    assert {m.value for m in AttemptStatusType} == {m.value for m in AttemptStatus}
    assert {m.value for m in AttemptReasonType} == {m.value for m in AttemptReason}


def test_start_returns_the_quote_the_review_screen_shows(
    graphql: GraphQL, asha: tuple[User, str], address: Address
) -> None:
    product, variant_id = shop(price=79900, vendor_name="Jaipur Looms", title="Block print kurta")
    cart_add(asha[0], variant_id, 2)

    attempt = started(graphql, asha[1], address)

    assert (attempt["status"], attempt["reason"], attempt["reasonExtra"]) == ("OPEN", None, None)
    assert attempt["paymentMethod"] == "COD"
    assert attempt["note"] == "Ring twice"
    (line,) = attempt["lines"]
    assert line["productId"] == str(product.pk)
    assert line["variantId"] == str(variant_id)
    assert line["title"] == "Block print kurta"
    assert (line["quantity"], line["unitPricePaise"], line["lineTotalPaise"]) == (2, 79900, 159800)
    (group,) = attempt["groups"]
    assert group["vendor"] == {"id": str(product.vendor_id), "name": "Jaipur Looms"}
    assert group["subtotalPaise"] == 159800
    assert attempt["totalPaise"] == group["totalPaise"]
    assert attempt["deliveryAddress"]["pincode"] == address.pincode
    assert attempt["orders"] == []
    assert not Order.objects.exists()


def test_confirm_places_the_orders_and_returns_them_with_the_attempt(
    graphql: GraphQL, asha: tuple[User, str], address: Address
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    attempt = started(graphql, asha[1], address)

    body = graphql(CONFIRM, {"id": attempt["id"]}, token=asha[1])

    assert "errors" not in body, body
    payload = body["data"]["checkoutConfirm"]
    assert payload["payment"] is None  # only for ONLINE
    assert payload["attempt"]["status"] == "COMMITTED"
    (order,) = payload["attempt"]["orders"]
    assert order["id"] == str(Order.objects.get().pk)
    assert (order["status"], order["totalPaise"]) == ("PLACED", attempt["totalPaise"])


def test_confirming_again_returns_the_same_orders(
    graphql: GraphQL, asha: tuple[User, str], address: Address
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    attempt = started(graphql, asha[1], address)
    first = graphql(CONFIRM, {"id": attempt["id"]}, token=asha[1])
    again = graphql(CONFIRM, {"id": attempt["id"]}, token=asha[1])
    assert again["data"] == first["data"]
    assert Order.objects.count() == 1


def test_a_confirmed_order_teaches_the_feed_once(
    graphql: GraphQL, asha: tuple[User, str], address: Address
) -> None:
    product, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    attempt = started(graphql, asha[1], address)
    graphql(CONFIRM, {"id": attempt["id"]}, token=asha[1])
    graphql(CONFIRM, {"id": attempt["id"]}, token=asha[1])  # a retry
    swipes = SwipeEvent.objects.filter(user=asha[0], action="order")
    assert [s.product_id for s in swipes] == [product.pk]


def test_an_online_confirm_comes_back_with_what_the_app_needs_to_pay_once(
    graphql: GraphQL, asha: tuple[User, str], address: Address, razorpay: FakeRazorpay
) -> None:
    _, variant_id = shop(price=79900)
    cart_add(asha[0], variant_id, 2)
    attempt = started(graphql, asha[1], address, method="ONLINE")

    first = graphql(CONFIRM, {"id": attempt["id"]}, token=asha[1])["data"]["checkoutConfirm"]
    again = graphql(CONFIRM, {"id": attempt["id"]}, token=asha[1])["data"]["checkoutConfirm"]

    (made,) = razorpay.orders
    assert first["payment"] == {
        "provider": "razorpay",
        "razorpayOrderId": made["id"],
        "amountPaise": attempt["totalPaise"],
        "keyId": KEY_ID,
    }
    assert again["payment"] == first["payment"]


def test_a_rejected_confirm_says_why_and_stays_rejected(
    graphql: GraphQL, asha: tuple[User, str], address: Address
) -> None:
    _, variant_id = shop(stock=5)
    cart_add(asha[0], variant_id, 1)
    attempt = started(graphql, asha[1], address)
    cart_add(asha[0], variant_id, 1)  # two now: not what was reviewed

    body = graphql(CONFIRM, {"id": attempt["id"]}, token=asha[1])

    assert code_of(body) == "attempt_closed"
    assert body["errors"][0]["extensions"]["extra"] == {
        "code": "attempt_closed",
        "attemptId": attempt["id"],
        "status": "rejected",
        "reason": "cart_changed",
        "reasonExtra": {},
    }
    stored = graphql(BY_ID, {"id": attempt["id"]}, token=asha[1])["data"]["checkoutAttempt"]
    assert (stored["status"], stored["reason"]) == ("REJECTED", "CART_CHANGED")
    assert not Order.objects.exists()


def test_cancel_fences_the_attempt(
    graphql: GraphQL, asha: tuple[User, str], address: Address
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    attempt = started(graphql, asha[1], address)

    cancelled = graphql(CANCEL, {"id": attempt["id"]}, token=asha[1])["data"]["checkoutCancel"]
    confirm = graphql(CONFIRM, {"id": attempt["id"]}, token=asha[1])

    assert (cancelled["status"], cancelled["reason"]) == ("CANCELLED", "CANCELLED_BY_CUSTOMER")
    assert confirm["errors"][0]["extensions"]["extra"]["status"] == "cancelled"
    assert not Order.objects.exists()


def test_the_same_key_with_another_request_names_the_attempt_to_resolve(
    graphql: GraphQL, asha: tuple[User, str], address: Address
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    attempt = started(graphql, asha[1], address)
    body = start(graphql, asha[1], AddressFactory.create(user=asha[0]))
    assert code_of(body) == "idempotency_conflict"
    assert body["errors"][0]["extensions"]["extra"]["attemptId"] == attempt["id"]


def test_the_attempt_can_be_found_by_its_id_or_its_key(
    graphql: GraphQL, asha: tuple[User, str], address: Address
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    attempt = started(graphql, asha[1], address, key="start-key")
    by_id = graphql(BY_ID, {"id": attempt["id"]}, token=asha[1])["data"]["checkoutAttempt"]
    by_key = graphql(BY_KEY, {"key": "start-key"}, token=asha[1])["data"]["checkoutAttemptByKey"]
    assert by_id == by_key == attempt
    none = graphql(BY_KEY, {"key": "never-used"}, token=asha[1])
    assert none["data"]["checkoutAttemptByKey"] is None


def test_someone_elses_attempt_looks_like_one_that_does_not_exist(
    graphql: GraphQL, asha: tuple[User, str], address: Address, firebase: FirebaseKit
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    attempt = started(graphql, asha[1], address, key="private")
    _, other = make_customer(firebase, "Bela")

    assert graphql(BY_ID, {"id": attempt["id"]}, token=other)["data"]["checkoutAttempt"] is None
    by_key = graphql(BY_KEY, {"key": "private"}, token=other)
    assert by_key["data"]["checkoutAttemptByKey"] is None
    assert code_of(graphql(CONFIRM, {"id": attempt["id"]}, token=other)) == "not_found"
    assert code_of(graphql(CANCEL, {"id": attempt["id"]}, token=other)) == "not_found"
    assert CheckoutAttempt.objects.get().status == "open"


def test_a_guest_must_sign_up_first(graphql: GraphQL, firebase: FirebaseKit) -> None:
    user, token = make_guest(firebase)
    assert code_of(start(graphql, token, AddressFactory.create(user=user))) == "signup_required"
    for query in (CONFIRM, CANCEL, BY_ID):
        assert code_of(graphql(query, {"id": str(uuid.uuid4())}, token=token)) == (
            "signup_required"
        )
    assert not CheckoutAttempt.objects.exists()


@pytest.mark.usefixtures("rate_limits")
def test_checkout_is_rate_limited_per_person(
    graphql: GraphQL, asha: tuple[User, str], address: Address
) -> None:
    for i in range(CHECKOUT_PER_USER.limit):
        assert code_of(start(graphql, asha[1], address, key=f"k{i}")) == "cart_empty"
    assert code_of(start(graphql, asha[1], address, key="one-too-many")) == "rate_limited"
    assert code_of(graphql(CONFIRM, {"id": str(uuid.uuid4())}, token=asha[1])) == "rate_limited"
    assert code_of(graphql(CANCEL, {"id": str(uuid.uuid4())}, token=asha[1])) == "rate_limited"
