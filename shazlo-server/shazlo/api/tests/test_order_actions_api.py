"""orderCancel and returnRequest over GraphQL."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of, make_customer, make_guest
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.orders.models import Order, Return
from shazlo.orders.tests.support import make_serviceable, place_order
from shazlo.orders.transitions import order_confirm, order_deliver, order_ship
from shazlo.users.models import User

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

CANCEL = """
mutation ($id: UUID!, $reason: String) {
  orderCancel(id: $id, reason: $reason) { id status history { status } items { id } }
}
"""
RETURN = """
mutation ($order: UUID!, $items: [UUID!]!, $reason: String!) {
  returnRequest(orderId: $order, itemIds: $items, reason: $reason) {
    id status items { id title } history { status }
  }
}
"""


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Asha")


def delivered(user: User, **fields: Any) -> Order:
    order, _ = place_order(user, **fields)
    order_confirm(order.pk)
    order_ship(order.pk)
    order_deliver(order.pk)
    return Order.objects.get(pk=order.pk)


# --- orderCancel ------------------------------------------------------------------------------


def test_the_customer_cancels_their_order(graphql: GraphQL, asha: tuple[User, str]) -> None:
    order, _ = place_order(asha[0])
    body = graphql(CANCEL, {"id": str(order.pk), "reason": "changed my mind"}, token=asha[1])
    assert "errors" not in body, body
    data = body["data"]["orderCancel"]
    assert data["status"] == "CANCELLED"
    assert [h["status"] for h in data["history"]] == ["PLACED", "CANCELLED"]
    assert Order.objects.get(pk=order.pk).cancel_reason == "changed my mind"


def test_cancelling_again_returns_the_cancelled_order(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    order, _ = place_order(asha[0])
    graphql(CANCEL, {"id": str(order.pk)}, token=asha[1])
    again = graphql(CANCEL, {"id": str(order.pk)}, token=asha[1])
    assert again["data"]["orderCancel"]["status"] == "CANCELLED"


def test_a_shipped_order_cannot_be_cancelled(graphql: GraphQL, asha: tuple[User, str]) -> None:
    order, _ = place_order(asha[0])
    order_confirm(order.pk)
    order_ship(order.pk)
    body = graphql(CANCEL, {"id": str(order.pk)}, token=asha[1])
    assert code_of(body) == "not_cancellable"
    extra = body["errors"][0]["extensions"]["extra"]
    assert (extra["from"], extra["to"]) == ("shipped", "cancelled")


def test_someone_elses_order_cannot_be_cancelled(
    graphql: GraphQL, asha: tuple[User, str], firebase: FirebaseKit
) -> None:
    _, bela_token = make_customer(firebase, "Bela")
    order, _ = place_order(asha[0])
    assert code_of(graphql(CANCEL, {"id": str(order.pk)}, token=bela_token)) == "not_found"
    assert Order.objects.get(pk=order.pk).status == "placed"


def test_a_guest_must_sign_up_to_cancel(graphql: GraphQL, firebase: FirebaseKit) -> None:
    _, token = make_guest(firebase)
    assert code_of(graphql(CANCEL, {"id": str(uuid.uuid4())}, token=token)) == "signup_required"


@pytest.mark.usefixtures("rate_limits")
def test_order_changes_are_rate_limited(graphql: GraphQL, asha: tuple[User, str]) -> None:
    from shazlo.orders.order_graphql import ORDER_WRITE_PER_USER

    for _ in range(ORDER_WRITE_PER_USER.limit):
        assert code_of(graphql(CANCEL, {"id": str(uuid.uuid4())}, token=asha[1])) == "not_found"
    assert code_of(graphql(CANCEL, {"id": str(uuid.uuid4())}, token=asha[1])) == "rate_limited"


# --- returnRequest ----------------------------------------------------------------------------


def test_the_customer_asks_to_return_a_delivered_item(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    order = delivered(asha[0], returnable=True, return_window_days=7)
    (item,) = order.items.all()
    body = graphql(
        RETURN,
        {"order": str(order.pk), "items": [str(item.pk)], "reason": "too small"},
        token=asha[1],
    )
    assert "errors" not in body, body
    data = body["data"]["returnRequest"]
    assert data["status"] == "RETURN_REQUESTED"
    assert data["history"][-1] == {"status": "RETURN_REQUESTED"}
    assert Return.objects.get().reason == "too small"


def test_an_item_that_cannot_be_returned_is_named_with_the_reason(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    order = delivered(asha[0], returnable=False, return_window_days=0)
    (item,) = order.items.all()
    body = graphql(
        RETURN, {"order": str(order.pk), "items": [str(item.pk)], "reason": "x"}, token=asha[1]
    )
    assert code_of(body) == "return_not_allowed"
    assert body["errors"][0]["extensions"]["extra"]["items"] == {str(item.pk): "not_returnable"}


def test_the_window_is_counted_from_the_delivery(graphql: GraphQL, asha: tuple[User, str]) -> None:
    order = delivered(asha[0], returnable=True, return_window_days=7)
    Order.objects.filter(pk=order.pk).update(delivered_at=datetime.now(UTC) - timedelta(days=8))
    (item,) = order.items.all()
    body = graphql(
        RETURN, {"order": str(order.pk), "items": [str(item.pk)], "reason": "late"}, token=asha[1]
    )
    assert code_of(body) == "return_not_allowed"
    assert body["errors"][0]["extensions"]["extra"]["items"] == {str(item.pk): "window_closed"}


def test_an_order_that_was_not_delivered_cannot_be_returned(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    order, _ = place_order(asha[0], returnable=True, return_window_days=7)
    (item,) = order.items.all()
    body = graphql(
        RETURN, {"order": str(order.pk), "items": [str(item.pk)], "reason": "x"}, token=asha[1]
    )
    assert code_of(body) == "invalid_transition"


def test_someone_elses_order_cannot_be_returned(
    graphql: GraphQL, asha: tuple[User, str], firebase: FirebaseKit
) -> None:
    _, bela_token = make_customer(firebase, "Bela")
    order = delivered(asha[0], returnable=True, return_window_days=7)
    (item,) = order.items.all()
    body = graphql(
        RETURN, {"order": str(order.pk), "items": [str(item.pk)], "reason": "x"}, token=bela_token
    )
    assert code_of(body) == "not_found"
    assert not Return.objects.exists()


def test_a_guest_must_sign_up_to_return(graphql: GraphQL, firebase: FirebaseKit) -> None:
    _, token = make_guest(firebase)
    body = graphql(
        RETURN,
        {"order": str(uuid.uuid4()), "items": [str(uuid.uuid4())], "reason": "x"},
        token=token,
    )
    assert code_of(body) == "signup_required"
