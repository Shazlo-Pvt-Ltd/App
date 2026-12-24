"""The cart through the real /graphql endpoint.

Tests marked "parity" keep what the old backend did (cart/add accumulates a quantity, cart/remove,
cart/<user_id>/); the others cover what it got wrong (any user's cart could be changed, quantity
-5 was accepted, two quick taps lost an update, the total was whatever the app said).
"""

import threading
import uuid
from typing import Any

import pytest
from django.db import IntegrityError, connection, transaction

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of, make_customer, make_guest
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory, variant
from shazlo.orders import services
from shazlo.orders.models import Cart, CartItem
from shazlo.orders.services import cart_add
from shazlo.users.models import User

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

FIELDS = "subtotalPaise lines { id quantity variant { id size pricePaise } product { id title } }"
CART = "{ cart { " + FIELDS + " } }"
ADD = (
    "mutation ($variant: UUID!, $quantity: Int!) "
    "{ cartAdd(variantId: $variant, quantity: $quantity) { " + FIELDS + " } }"
)
SET = (
    "mutation ($line: UUID!, $quantity: Int!) "
    "{ cartSetQuantity(lineId: $line, quantity: $quantity) { " + FIELDS + " } }"
)
REMOVE = "mutation ($line: UUID!) { cartRemove(lineId: $line) { " + FIELDS + " } }"


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Asha")


@pytest.fixture
def bela(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Bela")


def buyable(*variants: dict[str, Any], **extra: Any) -> CatalogItem:
    return VendorCatalogItemFactory.create(variants=list(variants), **extra)


def add(graphql: GraphQL, token: str, variant_id: str, quantity: int = 1) -> dict[str, Any]:
    body = graphql(ADD, {"variant": variant_id, "quantity": quantity}, token=token)
    assert "errors" not in body, body
    cart: dict[str, Any] = body["data"]["cartAdd"]
    return cart


# --- who may call -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("query", "variables"),
    [
        (CART, None),
        (ADD, {"variant": str(uuid.uuid4()), "quantity": 1}),
        (SET, {"line": str(uuid.uuid4()), "quantity": 1}),
        (REMOVE, {"line": str(uuid.uuid4())}),
    ],
)
def test_the_cart_needs_a_signed_in_person(
    graphql: GraphQL, query: str, variables: dict[str, Any] | None
) -> None:
    assert code_of(graphql(query, variables)) == "unauthenticated"


def test_a_guest_is_asked_to_sign_up(graphql: GraphQL, firebase: FirebaseKit) -> None:
    _, token = make_guest(firebase)
    assert code_of(graphql(CART, token=token)) == "signup_required"
    assert Cart.objects.count() == 0


# --- reading and adding (parity: cart/<user_id>/, cart/add/) ----------------------------


def test_a_new_cart_is_empty_and_reading_it_creates_nothing(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    assert graphql(CART, token=asha[1])["data"]["cart"] == {"subtotalPaise": 0, "lines": []}
    assert Cart.objects.count() == 0


def test_adding_shows_the_product_and_a_total_the_server_worked_out(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    shirt, kurta = variant(50000, size="M"), variant(120000, size="L")
    first, second = buyable(shirt, title="Shirt"), buyable(kurta, title="Kurta")
    add(graphql, asha[1], shirt["id"], 2)
    cart = add(graphql, asha[1], kurta["id"], 1)
    assert [(ln["product"]["title"], ln["quantity"]) for ln in cart["lines"]] == [
        ("Shirt", 2),
        ("Kurta", 1),
    ]
    assert cart["subtotalPaise"] == 2 * 50000 + 120000
    assert {ln["product"]["id"] for ln in cart["lines"]} == {str(first.pk), str(second.pk)}


def test_adding_the_same_variant_again_adds_to_its_quantity(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    v = variant()
    buyable(v)
    add(graphql, asha[1], v["id"], 1)
    cart = add(graphql, asha[1], v["id"], 2)
    assert [ln["quantity"] for ln in cart["lines"]] == [3]
    assert CartItem.objects.count() == 1


@pytest.mark.parametrize("quantity", [0, -5, 21])
def test_a_silly_quantity_is_refused(
    graphql: GraphQL, asha: tuple[User, str], quantity: int
) -> None:
    v = variant()
    buyable(v)
    body = graphql(ADD, {"variant": v["id"], "quantity": quantity}, token=asha[1])
    assert code_of(body) == "validation_error"
    assert CartItem.objects.count() == 0


def test_adding_cannot_push_a_line_past_the_limit(graphql: GraphQL, asha: tuple[User, str]) -> None:
    v = variant()
    buyable(v)
    add(graphql, asha[1], v["id"], 15)
    body = graphql(ADD, {"variant": v["id"], "quantity": 10}, token=asha[1])
    assert code_of(body) == "quantity_limit"
    assert CartItem.objects.get().quantity == 15


def test_an_unknown_variant_is_not_found(graphql: GraphQL, asha: tuple[User, str]) -> None:
    buyable(variant())
    body = graphql(ADD, {"variant": str(uuid.uuid4()), "quantity": 1}, token=asha[1])
    assert code_of(body) == "not_found"


def test_a_hidden_product_cannot_be_added(graphql: GraphQL, asha: tuple[User, str]) -> None:
    v = variant()
    buyable(v, status=CatalogItem.Status.HIDDEN)
    assert code_of(graphql(ADD, {"variant": v["id"], "quantity": 1}, token=asha[1])) == "not_found"


def test_a_scraped_product_cannot_be_bought_here(graphql: GraphQL, asha: tuple[User, str]) -> None:
    v = variant()
    CatalogItemFactory.create(variants=[v])  # scraped: links out to the original shop
    body = graphql(ADD, {"variant": v["id"], "quantity": 1}, token=asha[1])
    assert code_of(body) == "not_buyable"
    assert CartItem.objects.count() == 0


def test_the_cart_has_a_line_limit(
    graphql: GraphQL, asha: tuple[User, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services, "MAX_LINES", 1)
    first, second = variant(), variant()
    buyable(first)
    buyable(second)
    add(graphql, asha[1], first["id"])
    assert code_of(graphql(ADD, {"variant": second["id"], "quantity": 1}, token=asha[1])) == (
        "cart_full"
    )
    add(graphql, asha[1], first["id"])  # more of a line already in is still fine


# --- changing and removing (parity: cart/remove/) ---------------------------------------


def test_setting_a_quantity_replaces_it(graphql: GraphQL, asha: tuple[User, str]) -> None:
    v = variant(50000)
    buyable(v)
    line = add(graphql, asha[1], v["id"], 3)["lines"][0]["id"]
    body = graphql(SET, {"line": line, "quantity": 7}, token=asha[1])
    cart = body["data"]["cartSetQuantity"]
    assert cart["lines"][0]["quantity"] == 7 and cart["subtotalPaise"] == 7 * 50000


@pytest.mark.parametrize("quantity", [0, -1, 21])
def test_setting_a_silly_quantity_is_refused(
    graphql: GraphQL, asha: tuple[User, str], quantity: int
) -> None:
    v = variant()
    buyable(v)
    line = add(graphql, asha[1], v["id"], 3)["lines"][0]["id"]
    body = graphql(SET, {"line": line, "quantity": quantity}, token=asha[1])
    assert code_of(body) == "validation_error"
    assert CartItem.objects.get().quantity == 3


def test_removing_a_line_works_and_removing_it_again_is_fine(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    v = variant()
    buyable(v)
    line = add(graphql, asha[1], v["id"])["lines"][0]["id"]
    for _ in range(2):
        body = graphql(REMOVE, {"line": line}, token=asha[1])
        assert body["data"]["cartRemove"] == {"subtotalPaise": 0, "lines": []}


def test_someone_elses_cart_line_cannot_be_changed_or_removed(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    v = variant()
    buyable(v)
    line = add(graphql, asha[1], v["id"], 2)["lines"][0]["id"]
    assert code_of(graphql(SET, {"line": line, "quantity": 9}, token=bela[1])) == "not_found"
    graphql(REMOVE, {"line": line}, token=bela[1])  # a no-op, like any unknown id
    assert CartItem.objects.get().quantity == 2


def test_two_people_have_separate_carts(
    graphql: GraphQL, asha: tuple[User, str], bela: tuple[User, str]
) -> None:
    v = variant()
    buyable(v)
    add(graphql, asha[1], v["id"])
    assert graphql(CART, token=bela[1])["data"]["cart"]["lines"] == []


# --- the cart follows the catalog -------------------------------------------------------


def test_the_cart_shows_the_current_price_not_the_price_when_it_was_added(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    v = variant(50000)
    product = buyable(v)
    add(graphql, asha[1], v["id"], 2)
    CatalogItem.objects.filter(pk=product.pk).update(variants=[{**v, "price_paise": 60000}])
    assert graphql(CART, token=asha[1])["data"]["cart"]["subtotalPaise"] == 120000


def test_a_withdrawn_product_or_removed_variant_drops_out_of_the_cart_and_total(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    keep, withdrawn, removed = variant(10000), variant(20000), variant(30000)
    buyable(keep)
    gone = buyable(withdrawn)
    changed = buyable(removed)
    for v in (keep, withdrawn, removed):
        add(graphql, asha[1], v["id"])
    CatalogItem.objects.filter(pk=gone.pk).update(status=CatalogItem.Status.HIDDEN)
    CatalogItem.objects.filter(pk=changed.pk).update(variants=[variant(30000)])
    cart = graphql(CART, token=asha[1])["data"]["cart"]
    assert [ln["variant"]["id"] for ln in cart["lines"]] == [keep["id"]]
    assert cart["subtotalPaise"] == 10000


# --- the database refuses what the code should never allow ------------------------------


def test_the_database_itself_refuses_a_bad_quantity(asha: tuple[User, str]) -> None:
    product = buyable(variant())
    cart = Cart.objects.create(user=asha[0])
    for quantity in (0, 21):
        with pytest.raises(IntegrityError), transaction.atomic():
            CartItem.objects.create(
                cart=cart, variant_id=uuid.uuid4(), product=product, quantity=quantity
            )


# --- two taps at once -------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_simultaneous_adds_are_not_lost() -> None:
    """The old cart read, changed and saved a JSON list, so two quick taps overwrote each
    other. Four threads add one each, five times: every one of the 20 must count."""
    from shazlo.users.tests.factories import UserFactory

    user = UserFactory.create()
    v = variant()
    buyable(v)
    errors: list[BaseException] = []

    def worker() -> None:
        try:
            for _ in range(5):
                cart_add(user, uuid.UUID(v["id"]), 1)
        except BaseException as exc:  # noqa: BLE001 - reported below, with the thread's own error
            errors.append(exc)
        finally:
            connection.close()

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert errors == []
    assert CartItem.objects.get().quantity == 20


def test_a_withdrawn_line_nobody_can_see_does_not_fill_the_cart(
    graphql: GraphQL, asha: tuple[User, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services, "MAX_LINES", 1)
    gone, first, second = variant(), variant(), variant()
    withdrawn = buyable(gone)
    buyable(first)
    buyable(second)
    add(graphql, asha[1], gone["id"])
    CatalogItem.objects.filter(pk=withdrawn.pk).update(status=CatalogItem.Status.HIDDEN)
    add(graphql, asha[1], first["id"])
    assert code_of(graphql(ADD, {"variant": second["id"], "quantity": 1}, token=asha[1])) == (
        "cart_full"
    )
