"""orderPlace, orders and order over GraphQL."""

import base64
import uuid
from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of, make_customer, make_guest
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.feed.models import SwipeEvent, UserTasteCluster
from shazlo.orders.models import CartItem, Inventory, Order
from shazlo.orders.order_graphql import OrderStatusType, PaymentMethodType, PaymentStatusType
from shazlo.orders.services import cart_add
from shazlo.orders.states import OrderStatus, PaymentMethod, PaymentStatus
from shazlo.orders.tests.factories import InventoryFactory, OrderFactory, OrderItemFactory
from shazlo.users.models import Address, ServiceablePincode, User, UserProfile
from shazlo.users.tests.factories import AddressFactory

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

PLACE = """
mutation ($input: OrderPlaceInput!, $key: String!) {
  orderPlace(input: $input, idempotencyKey: $key) {
    payment { provider }
    orders {
      id number status paymentMethod paymentStatus subtotalPaise deliveryFeePaise totalPaise
      placedAt paymentDueAt eta cursor
      vendor { id name }
      items { id title size color imageUrl unitPricePaise quantity }
      history { status at }
    }
  }
}
"""
LIST = """
query ($cursor: String, $limit: Int) {
  orders(cursor: $cursor, limit: $limit) { id number cursor }
}
"""
ONE = (
    "query ($id: UUID!) { order(id: $id) { id number status items { title } history { status } } }"
)


@pytest.fixture(autouse=True)
def serviceable() -> None:
    ServiceablePincode.objects.create(pincode="380009", area="Ashram Road")


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    user, token = make_customer(firebase, "Asha")
    UserProfile.objects.create(user=user)  # a real customer has one; the order swipe needs it
    return user, token


def shop(price: int = 79900, stock: int = 10, **fields: Any) -> tuple[Any, uuid.UUID]:
    v = variant(price)
    product = VendorCatalogItemFactory.create(
        variants=[v], images=[{"url": "https://i.example.test/a.jpg", "position": 0}], **fields
    )
    variant_id = uuid.UUID(v["id"])
    InventoryFactory.create(
        variant_id=variant_id, product=product, vendor_id=product.vendor_id, on_hand=stock
    )
    return product, variant_id


def place(
    graphql: GraphQL, user: User, token: str, key: str = "k1", method: str = "COD", **extra: Any
) -> dict[str, Any]:
    address = AddressFactory.create(user=user)
    data = {"addressId": str(address.pk), "paymentMethod": method, **extra}
    return graphql(PLACE, {"input": data, "key": key}, token=token)


# --- the enums stay in step with the rules -------------------------------------------------


def test_the_graphql_enums_have_exactly_the_states_the_rules_have() -> None:
    assert {m.value for m in OrderStatusType} == {m.value for m in OrderStatus}
    assert {m.value for m in PaymentMethodType} == {m.value for m in PaymentMethod}
    assert {m.value for m in PaymentStatusType} == {m.value for m in PaymentStatus}


# --- orderPlace -------------------------------------------------------------------------------


def test_placing_an_order_returns_it_in_full(graphql: GraphQL, asha: tuple[User, str]) -> None:
    product, variant_id = shop(price=79900, vendor_name="Jaipur Looms", title="Block print kurta")
    cart_add(asha[0], variant_id, 2)

    body = place(graphql, *asha, note="Ring twice")

    assert "errors" not in body, body
    payload = body["data"]["orderPlace"]
    assert payload["payment"] is None  # only for ONLINE
    (order,) = payload["orders"]
    assert order["number"].startswith("SHZ-")
    assert (order["status"], order["paymentMethod"], order["paymentStatus"]) == (
        "PLACED",
        "COD",
        "PENDING",
    )
    assert (order["subtotalPaise"], order["deliveryFeePaise"], order["totalPaise"]) == (
        159800,
        0,
        159800,
    )
    assert order["vendor"] == {"id": str(product.vendor_id), "name": "Jaipur Looms"}
    assert order["paymentDueAt"] is None  # cash on delivery has no payment deadline
    assert order["eta"] is None
    (item,) = order["items"]
    assert (item["title"], item["size"], item["color"], item["quantity"]) == (
        "Block print kurta",
        "M",
        "Red",
        2,
    )
    assert (item["unitPricePaise"], item["imageUrl"]) == (79900, "https://i.example.test/a.jpg")
    assert [h["status"] for h in order["history"]] == ["PLACED"]
    assert not CartItem.objects.filter(cart__user=asha[0]).exists()
    assert Inventory.objects.get(pk=variant_id).reserved == 2


def test_the_server_never_takes_a_price_from_the_app(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    _, variant_id = shop(price=79900)
    cart_add(asha[0], variant_id, 1)
    # The schema has no field for a price or total, so one cannot even be sent.
    body = place(graphql, *asha, totalPaise=1)
    assert "errors" in body
    assert not Order.objects.exists()


def test_the_same_key_returns_the_same_order(graphql: GraphQL, asha: tuple[User, str]) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    first = place(graphql, *asha, key="retry")["data"]["orderPlace"]["orders"]
    again = place(graphql, *asha, key="retry")["data"]["orderPlace"]["orders"]
    assert [o["id"] for o in again] == [o["id"] for o in first]
    assert Order.objects.count() == 1


def test_a_guest_must_sign_up_first(graphql: GraphQL, firebase: FirebaseKit) -> None:
    user, token = make_guest(firebase)
    body = place(graphql, user, token)
    assert code_of(body) == "signup_required"
    assert not Order.objects.exists()


def test_no_token_is_refused(graphql: GraphQL) -> None:
    body = graphql(
        PLACE, {"input": {"addressId": str(uuid.uuid4()), "paymentMethod": "COD"}, "key": "k"}
    )
    assert code_of(body) == "unauthenticated"


def test_not_enough_stock_says_which_lines_and_how_many_are_left(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    _, variant_id = shop(stock=1)
    cart_add(asha[0], variant_id, 3)
    body = place(graphql, *asha)
    assert code_of(body) == "stock_unavailable"
    (line,) = body["errors"][0]["extensions"]["extra"]["lines"]
    assert line == {"variantId": str(variant_id), "wanted": 3, "available": 1}
    assert not Order.objects.exists()


def test_online_payment_is_refused_while_switched_off(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    assert code_of(place(graphql, *asha, method="ONLINE")) == "online_payments_disabled"


def test_an_unknown_payment_method_never_reaches_the_server(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    assert "errors" in place(graphql, *asha, method="BITCOIN")


@pytest.mark.usefixtures("rate_limits")
def test_placing_is_rate_limited_per_person(graphql: GraphQL, asha: tuple[User, str]) -> None:
    from shazlo.api.checkout_graphql import ORDER_PLACE_PER_USER

    for i in range(ORDER_PLACE_PER_USER.limit):
        assert code_of(place(graphql, *asha, key=f"k{i}")) == "cart_empty"
    assert code_of(place(graphql, *asha, key="one-too-many")) == "rate_limited"


# --- the order is also a swipe for the feed --------------------------------------------------


def test_an_order_teaches_the_feed_once(graphql: GraphQL, asha: tuple[User, str]) -> None:
    from shazlo.catalog.tests.factories import (
        CatalogItemFactory,
        ProductEmbeddingFactory,
        unit_vector,
    )

    product, variant_id = shop()
    ProductEmbeddingFactory.create(product=product, embedding=unit_vector(0))
    product.feed_eligible = True
    product.save()
    # A second product, so the catalog average differs from the bought one (a product that is
    # exactly the average has no direction and teaches nothing).
    ProductEmbeddingFactory.create(product=CatalogItemFactory.create(), embedding=unit_vector(1))
    cart_add(asha[0], variant_id, 1)

    place(graphql, *asha, key="same")
    place(graphql, *asha, key="same")  # a retry

    swipes = SwipeEvent.objects.filter(user=asha[0], action="order")
    assert swipes.count() == 1
    assert swipes.get().product_id == product.pk
    assert UserTasteCluster.objects.filter(user=asha[0]).exists()


def test_an_order_is_placed_even_if_the_swipe_cannot_be_recorded(
    graphql: GraphQL, firebase: FirebaseKit
) -> None:
    user, token = make_customer(firebase, "Bela")  # no profile row, so the swipe fails
    _, variant_id = shop()
    cart_add(user, variant_id, 1)
    body = place(graphql, user, token)
    assert "errors" not in body
    assert Order.objects.count() == 1


# --- orders and order -------------------------------------------------------------------------


def test_orders_are_listed_newest_first_and_pages_follow_the_cursor(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    from datetime import UTC, datetime

    made = [
        OrderFactory.create(customer=asha[0], placed_at=datetime(2026, 11, d, 9, 0, tzinfo=UTC))
        for d in (1, 2, 3, 4, 5)
    ]
    OrderFactory.create()  # someone else's, never shown
    newest_first = [str(o.pk) for o in reversed(made)]

    page = graphql(LIST, {"limit": 2}, token=asha[1])["data"]["orders"]
    assert [o["id"] for o in page] == newest_first[:2]
    second = graphql(LIST, {"cursor": page[-1]["cursor"], "limit": 2}, token=asha[1])
    assert [o["id"] for o in second["data"]["orders"]] == newest_first[2:4]
    third = graphql(
        LIST, {"cursor": second["data"]["orders"][-1]["cursor"], "limit": 2}, token=asha[1]
    )
    assert [o["id"] for o in third["data"]["orders"]] == newest_first[4:]
    last = third["data"]["orders"][-1]["cursor"]
    assert graphql(LIST, {"cursor": last}, token=asha[1])["data"]["orders"] == []


def test_orders_placed_at_the_same_moment_are_never_skipped_or_repeated(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    from datetime import UTC, datetime

    moment = datetime(2026, 11, 3, 9, 0, tzinfo=UTC)
    made = [OrderFactory.create(customer=asha[0], placed_at=moment) for _ in range(5)]
    seen: list[str] = []
    cursor = None
    for _ in range(5):
        page = graphql(LIST, {"cursor": cursor, "limit": 2}, token=asha[1])["data"]["orders"]
        if not page:
            break
        seen += [o["id"] for o in page]
        cursor = page[-1]["cursor"]
    assert sorted(seen) == sorted(str(o.pk) for o in made)
    assert len(seen) == len(set(seen))


@pytest.mark.parametrize("limit", [0, 51, -1])
def test_a_page_size_outside_1_to_50_is_refused(
    graphql: GraphQL, asha: tuple[User, str], limit: int
) -> None:
    assert code_of(graphql(LIST, {"limit": limit}, token=asha[1])) == "validation_error"


def test_a_made_up_cursor_is_refused(graphql: GraphQL, asha: tuple[User, str]) -> None:
    assert code_of(graphql(LIST, {"cursor": "not-a-cursor"}, token=asha[1])) == "validation_error"


def test_one_order_shows_its_items_and_history(graphql: GraphQL, asha: tuple[User, str]) -> None:
    order = OrderFactory.create(customer=asha[0])
    OrderItemFactory.create(order=order, title="Cotton kurta")
    data = graphql(ONE, {"id": str(order.pk)}, token=asha[1])["data"]["order"]
    assert data["number"] == order.number
    assert [i["title"] for i in data["items"]] == ["Cotton kurta"]


WHERE = """
query ($id: UUID!) {
  order(id: $id) {
    deliveryAddress { recipientName phone line1 line2 landmark city state pincode }
  }
}
"""


def test_an_order_keeps_the_address_it_was_placed_with(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    _, variant_id = shop()
    cart_add(asha[0], variant_id, 1)
    (placed,) = place(graphql, *asha)["data"]["orderPlace"]["orders"]
    address = Address.objects.get(user=asha[0])
    kept = {
        "recipientName": address.recipient_name,
        "phone": address.phone,
        "line1": address.line1,
        "line2": address.line2,
        "landmark": address.landmark,
        "city": address.city,
        "state": address.state,
        "pincode": address.pincode,
    }
    Address.objects.filter(pk=address.pk).update(line1="Moved since")

    data = graphql(WHERE, {"id": placed["id"]}, token=asha[1])["data"]["order"]

    assert data["deliveryAddress"] == kept


@pytest.mark.parametrize("snapshot", [{}, {"recipient_name": "", "line1": "", "pincode": ""}])
def test_an_order_with_no_address_left_has_none(
    graphql: GraphQL, asha: tuple[User, str], snapshot: dict[str, str]
) -> None:
    order = OrderFactory.create(customer=asha[0], address_snapshot=snapshot)
    data = graphql(WHERE, {"id": str(order.pk)}, token=asha[1])["data"]["order"]
    assert data == {"deliveryAddress": None}


ADDRESS = {
    "recipient_name": "Asha",
    "phone": "+919876543210",
    "line1": "4 Law Garden",
    "line2": "",
    "landmark": "",
    "city": "Ahmedabad",
    "state": "Gujarat",
    "pincode": "380009",
}


@pytest.mark.parametrize(
    "snapshot",
    [
        {name: value for name, value in ADDRESS.items() if name != "landmark"},
        ADDRESS | {"label": "home"},
        ADDRESS | {"state": None},
    ],
    ids=["a field is missing", "a field is not known here", "a field is null"],
)
def test_an_address_another_release_stored_does_not_fail_the_whole_list(
    graphql: GraphQL, asha: tuple[User, str], snapshot: dict[str, str | None]
) -> None:
    """During a deploy or after a rollback, Core reads copies a newer or older Core has written."""
    OrderFactory.create(customer=asha[0], address_snapshot=ADDRESS)
    odd = OrderFactory.create(customer=asha[0], address_snapshot=snapshot)

    listed = graphql("{ orders { id } }", token=asha[1])
    assert "errors" not in listed, listed
    assert len(listed["data"]["orders"]) == 2

    shown = graphql(WHERE, {"id": str(odd.pk)}, token=asha[1])["data"]["order"]["deliveryAddress"]
    assert (shown["line1"], shown["pincode"]) == ("4 Law Garden", "380009")


def test_someone_elses_order_looks_like_one_that_does_not_exist(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    theirs = OrderFactory.create()
    assert graphql(ONE, {"id": str(theirs.pk)}, token=asha[1])["data"]["order"] is None
    assert graphql(ONE, {"id": str(uuid.uuid4())}, token=asha[1])["data"]["order"] is None


def test_a_guest_cannot_read_orders(graphql: GraphQL, firebase: FirebaseKit) -> None:
    _, token = make_guest(firebase)
    assert code_of(graphql(LIST, token=token)) == "signup_required"
    assert code_of(graphql(ONE, {"id": str(uuid.uuid4())}, token=token)) == "signup_required"


@pytest.mark.parametrize(
    "stamp",
    [
        "9999-12-31T23:59:59-23:59",  # past the end of the calendar in UTC
        "0001-01-01T00:00:00+23:59",  # before its start
        "2026-11-01T09:00:00",  # no zone
    ],
)
def test_a_cursor_with_an_impossible_time_is_refused(
    graphql: GraphQL, asha: tuple[User, str], stamp: str
) -> None:
    cursor = base64.urlsafe_b64encode(f"{stamp}|{uuid.uuid4()}".encode()).decode()
    assert code_of(graphql(LIST, {"cursor": cursor}, token=asha[1])) == "validation_error"
