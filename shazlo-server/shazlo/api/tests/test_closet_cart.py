"""closetAddToCart: put products from one of your closets into your cart.

Parity with the old closets/add-to-cart: one of each, and anything already in the cart is left
alone. New: it is all or nothing, so a product that needs a size (or cannot be bought here) is
reported instead of silently skipped.
"""

import uuid
from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of, make_customer
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory, variant
from shazlo.closets.models import Closet, ClosetMember
from shazlo.closets.services import closet_add_item, closet_create, closet_invite, closet_join
from shazlo.orders.models import CartItem
from shazlo.orders.services import cart_add
from shazlo.users.models import User

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

ADD = (
    "mutation ($closet: UUID!, $products: [UUID!]!) "
    "{ closetAddToCart(closetId: $closet, productIds: $products) "
    "{ subtotalPaise lines { quantity product { id } } } }"
)


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Asha")


def closet_with(user: User, *products: CatalogItem) -> Closet:
    closet = closet_create(user, "Wedding")
    for product in products:
        closet_add_item(user, [closet.pk], product.pk)
    return closet


def run(graphql: GraphQL, token: str, closet: Closet, *products: CatalogItem) -> dict[str, Any]:
    return graphql(
        ADD, {"closet": str(closet.pk), "products": [str(p.pk) for p in products]}, token=token
    )


def test_each_product_goes_into_the_cart_once(graphql: GraphQL, asha: tuple[User, str]) -> None:
    one, two = variant(50000), variant(70000)
    first, second = (
        VendorCatalogItemFactory.create(variants=[one]),
        (VendorCatalogItemFactory.create(variants=[two])),
    )
    closet = closet_with(asha[0], first, second)
    cart = run(graphql, asha[1], closet, first, second)["data"]["closetAddToCart"]
    assert [ln["quantity"] for ln in cart["lines"]] == [1, 1]
    assert cart["subtotalPaise"] == 120000


def test_a_viewer_can_buy_from_a_closet_they_cannot_change(
    graphql: GraphQL, asha: tuple[User, str], firebase: FirebaseKit
) -> None:
    product = VendorCatalogItemFactory.create(variants=[variant(50000)])
    closet = closet_with(asha[0], product)
    bela, bela_token = make_customer(firebase, "Bela")
    closet_join(bela, closet_invite(asha[0], closet.pk, ClosetMember.Role.VIEWER))
    cart = run(graphql, bela_token, closet, product)["data"]["closetAddToCart"]
    assert [ln["product"]["id"] for ln in cart["lines"]] == [str(product.pk)]


def test_a_product_already_in_the_cart_is_left_alone(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    v = variant()
    product = VendorCatalogItemFactory.create(variants=[v])
    cart_add(asha[0], uuid.UUID(v["id"]), 3)
    closet = closet_with(asha[0], product)
    run(graphql, asha[1], closet, product)
    assert CartItem.objects.get().quantity == 3


def test_a_product_that_needs_a_size_is_reported_and_nothing_is_added(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    easy = VendorCatalogItemFactory.create(variants=[variant()])
    sized = VendorCatalogItemFactory.create(variants=[variant(size="S"), variant(size="M")])
    closet = closet_with(asha[0], easy, sized)
    body = run(graphql, asha[1], closet, easy, sized)
    assert code_of(body) == "cannot_add_to_cart"
    extra = body["errors"][0]["extensions"]["extra"]
    assert extra["needsVariant"] == [str(sized.pk)] and extra["notBuyable"] == []
    assert CartItem.objects.count() == 0  # not even the easy one


def test_a_scraped_product_is_reported_as_not_buyable_here(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    scraped = CatalogItemFactory.create(variants=[variant()])
    closet = closet_with(asha[0], scraped)
    body = run(graphql, asha[1], closet, scraped)
    assert body["errors"][0]["extensions"]["extra"]["notBuyable"] == [str(scraped.pk)]
    assert CartItem.objects.count() == 0


def test_a_product_that_is_not_in_the_closet_is_not_found(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    inside = VendorCatalogItemFactory.create(variants=[variant()])
    outside = VendorCatalogItemFactory.create(variants=[variant()])
    closet = closet_with(asha[0], inside)
    assert code_of(run(graphql, asha[1], closet, inside, outside)) == "not_found"
    assert CartItem.objects.count() == 0


def test_someone_elses_closet_is_not_found(
    graphql: GraphQL, asha: tuple[User, str], firebase: FirebaseKit
) -> None:
    product = VendorCatalogItemFactory.create(variants=[variant()])
    bela, bela_token = make_customer(firebase, "Bela")
    closet = closet_with(bela, product)
    assert code_of(run(graphql, asha[1], closet, product)) == "not_found"
    assert CartItem.objects.count() == 0
    assert code_of(run(graphql, bela_token, closet, product)) is None  # her own works


def test_an_empty_list_is_refused(graphql: GraphQL, asha: tuple[User, str]) -> None:
    closet = closet_create(asha[0], "Empty")
    assert code_of(run(graphql, asha[1], closet)) == "validation_error"
