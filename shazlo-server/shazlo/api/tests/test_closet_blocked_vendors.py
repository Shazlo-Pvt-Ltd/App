"""A vendor that may not sell disappears from closets and invite previews, as it does from the
feed and product pages, and comes back once it is approved again."""

import uuid
from typing import Any

import pytest
from django.test import Client

from conftest import GraphQL
from shazlo.auth.tests.customers import code_of, make_customer
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem, VendorState
from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.closets.selectors import closet_preview
from shazlo.closets.services import closet_add_item, closet_create, closet_invite
from shazlo.orders.tests.support import shop
from shazlo.users.models import User

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

CLOSET = """query ($id: UUID!) { closet(id: $id) {
  itemCount items { id } entries { product { id } } } }"""
ADD_TO_CART = """mutation ($id: UUID!, $products: [UUID!]!) {
  closetAddToCart(closetId: $id, productIds: $products) { lines { id } } }"""


@pytest.fixture
def asha(firebase: FirebaseKit) -> tuple[User, str]:
    return make_customer(firebase, "Asha")


def photo(name: str) -> dict[str, Any]:
    return {"images": [{"url": f"https://img.example.test/{name}.jpg"}]}


def set_status(product: CatalogItem, status: str) -> None:
    assert product.vendor_id is not None
    VendorState.objects.update_or_create(
        vendor_id=product.vendor_id, defaults={"status": status, "status_version": 1}
    )


def shown(graphql: GraphQL, closet_id: uuid.UUID, token: str) -> tuple[int, list[str], list[str]]:
    closet = graphql(CLOSET, {"id": str(closet_id)}, token=token)["data"]["closet"]
    return (
        closet["itemCount"],
        [item["id"] for item in closet["items"]],
        [entry["product"]["id"] for entry in closet["entries"]],
    )


@pytest.mark.parametrize(
    "status", [s for s in VendorState.Status.values if s != VendorState.Status.APPROVED]
)
def test_a_vendor_that_may_not_sell_is_left_out_everywhere_and_comes_back(
    graphql: GraphQL, client: Client, asha: tuple[User, str], status: str
) -> None:
    user, token = asha
    blocked, _ = shop()
    CatalogItem.objects.filter(pk=blocked.pk).update(**photo("blocked"))
    fine = CatalogItemFactory.create(**photo("fine"))
    closet = closet_create(user, "Wedding")
    for item in (fine, blocked):
        closet_add_item(user, [closet.pk], item.pk)
    link = closet_invite(user, closet.pk)

    set_status(blocked, status)

    assert shown(graphql, closet.pk, token) == (1, [str(fine.pk)], [str(fine.pk)])
    preview = closet_preview(link)
    assert preview is not None
    assert (preview.item_count, preview.image_urls) == (1, ["https://img.example.test/fine.jpg"])
    page = client.get(f"/api/v1/public/closet-invites/{link}").json()
    assert (page["item_count"], page["previews"]) == (1, ["https://img.example.test/fine.jpg"])

    set_status(blocked, VendorState.Status.APPROVED)
    assert shown(graphql, closet.pk, token)[0] == 2  # hidden, never removed


def test_buying_a_blocked_product_from_an_old_screen_still_says_why(
    graphql: GraphQL, asha: tuple[User, str]
) -> None:
    """The app may still be showing the closet as it was: 'not found' would tell it nothing."""
    user, token = asha
    blocked, _ = shop()
    closet = closet_create(user, "Wedding")
    closet_add_item(user, [closet.pk], blocked.pk)
    set_status(blocked, "suspended")
    body = graphql(ADD_TO_CART, {"id": str(closet.pk), "products": [str(blocked.pk)]}, token=token)
    assert code_of(body) == "cannot_add_to_cart"
    extra = body["errors"][0]["extensions"]["extra"]
    assert extra["vendorNotApproved"] == [str(blocked.pk)]


def test_reading_closets_costs_the_same_however_many_there_are(
    graphql: GraphQL, asha: tuple[User, str], django_assert_max_num_queries: Any
) -> None:
    user, token = asha
    for _ in range(5):
        closet = closet_create(user, "Wedding")
        closet_add_item(user, [closet.pk], shop()[0].pk)
    with django_assert_max_num_queries(8):
        body = graphql("{ closets { itemCount } }", token=token)
    assert [c["itemCount"] for c in body["data"]["closets"]] == [1] * 5
