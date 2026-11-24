"""The Liked list (likedProducts) and taking a like back (likeRemove)."""

import uuid
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from conftest import GraphQL
from shazlo.auth.tests.firebase_support import FirebaseKit, new_uid
from shazlo.catalog.models import CatalogItem, VendorState
from shazlo.catalog.tests.factories import (
    CatalogItemFactory,
    ProductEmbeddingFactory,
    VendorCatalogItemFactory,
    unit_vector,
)
from shazlo.core.exceptions import ApplicationError
from shazlo.feed.models import SwipeEvent, UserTasteCluster
from shazlo.feed.selectors import liked_products
from shazlo.feed.services import SwipeData, like_remove, swipe_record
from shazlo.users.models import User
from shazlo.users.services import user_create_guest

pytestmark = pytest.mark.django_db

Action = SwipeEvent.Action


@pytest.fixture
def user() -> User:
    return user_create_guest()


def act(user: User, item: CatalogItem, action: str = Action.LIKE) -> None:
    data = SwipeData(product_id=item.pk, action=Action(action), client_event_id=uuid.uuid4())
    swipe_record(user, data)


def liked(user: User, **page: Any) -> list[uuid.UUID]:
    return [like.product.pk for like in liked_products(user, **page)]


# --- what is on the list -------------------------------------------------------------------


def test_the_list_holds_likes_newest_first(user: User) -> None:
    first, second = CatalogItemFactory.create(), CatalogItemFactory.create()
    act(user, first)
    act(user, second)
    assert liked(user) == [second.pk, first.pk]


def test_only_a_like_puts_a_product_on_the_list(user: User) -> None:
    for action in (Action.DISLIKE, Action.SAVE, Action.CART):
        act(user, CatalogItemFactory.create(), action)
    assert liked(user) == []


def test_the_latest_action_decides(user: User) -> None:
    """Liked, then saved later (for example after "Start swiping again"): no longer liked."""
    item = CatalogItemFactory.create()
    act(user, item)
    act(user, item, Action.SAVE)
    assert liked(user) == []


def test_a_product_liked_twice_is_listed_once_at_its_newest_like(user: User) -> None:
    item, other = CatalogItemFactory.create(), CatalogItemFactory.create()
    act(user, item)
    act(user, other)
    act(user, item)
    assert liked(user) == [item.pk, other.pk]


def test_someone_elses_likes_are_not_on_my_list(user: User) -> None:
    act(user_create_guest(), CatalogItemFactory.create())
    assert liked(user) == []


def test_a_hidden_product_or_a_blocked_vendors_product_leaves_the_list(user: User) -> None:
    hidden, blocked = CatalogItemFactory.create(), VendorCatalogItemFactory.create()
    assert blocked.vendor_id is not None
    act(user, hidden)
    act(user, blocked)
    CatalogItem.objects.filter(pk=hidden.pk).update(status=CatalogItem.Status.HIDDEN)
    VendorState.objects.create(vendor_id=blocked.vendor_id, status=VendorState.Status.SUSPENDED)
    assert liked(user) == []


def test_a_sold_out_product_stays_on_the_list(user: User) -> None:
    sold_out = VendorCatalogItemFactory.create()  # never counted, so nothing in stock
    act(user, sold_out)
    assert liked(user) == [sold_out.pk]


# --- pages ------------------------------------------------------------------------------------


def test_pages_follow_on_from_the_last_cursor_without_repeats(user: User) -> None:
    items = [CatalogItemFactory.create() for _ in range(5)]
    for item in items:
        act(user, item)
    first = liked_products(user, limit=2)
    second = liked_products(user, limit=2, cursor=first[-1].cursor)
    third = liked_products(user, limit=2, cursor=second[-1].cursor)
    seen = [like.product.pk for page in (first, second, third) for like in page]
    assert seen == [item.pk for item in reversed(items)]


def test_a_like_made_while_paging_does_not_shift_the_next_page(user: User) -> None:
    older, old = CatalogItemFactory.create(), CatalogItemFactory.create()
    act(user, older)
    act(user, old)
    first = liked_products(user, limit=1)
    act(user, CatalogItemFactory.create())  # arrives at the top meanwhile
    assert [like.product.pk for like in liked_products(user, limit=1, cursor=first[-1].cursor)] == [
        older.pk
    ]


@pytest.mark.parametrize(
    ("page", "field"),
    [({"limit": 0}, "limit"), ({"limit": 51}, "limit"), ({"cursor": "not-a-cursor"}, "cursor")],
)
def test_a_bad_page_request_names_the_field(user: User, page: dict[str, Any], field: str) -> None:
    with pytest.raises(ApplicationError) as error:
        liked_products(user, **page)
    assert error.value.extra["code"] == "validation_error"
    assert field in error.value.extra["fields"]


# --- likeRemove -------------------------------------------------------------------------------


def test_removing_a_like_takes_it_off_and_liking_again_puts_it_back(user: User) -> None:
    item = CatalogItemFactory.create()
    act(user, item)
    like_remove(user, item.pk)
    assert liked(user) == []
    act(user, item)
    assert liked(user) == [item.pk]


def test_removing_twice_or_removing_what_was_never_liked_records_nothing_more(user: User) -> None:
    item, never = CatalogItemFactory.create(), CatalogItemFactory.create()
    act(user, item)
    like_remove(user, item.pk)
    like_remove(user, item.pk)
    like_remove(user, never.pk)
    like_remove(user, uuid.uuid4())
    assert SwipeEvent.objects.filter(action=Action.UNLIKE).count() == 1


def test_removing_a_like_does_not_change_taste(user: User) -> None:
    item = ProductEmbeddingFactory.create(embedding=unit_vector(3)).product
    ProductEmbeddingFactory.create(embedding=unit_vector(4))  # a catalog mean to centre on
    act(user, item)
    before = list(UserTasteCluster.objects.get(user=user).centroid)
    like_remove(user, item.pk)
    assert list(UserTasteCluster.objects.get(user=user).centroid) == before


def test_removing_a_like_does_not_change_anyone_elses_list(user: User) -> None:
    other = user_create_guest()
    item = CatalogItemFactory.create()
    act(user, item)
    act(other, item)
    like_remove(user, item.pk)
    assert liked(other) == [item.pk]


# --- through the endpoint ----------------------------------------------------------------------

LIKED = """query ($cursor: String, $limit: Int) {
  likedProducts(cursor: $cursor, limit: $limit) {
    cursor likedAt product { id title variants { size inStock } }
  }
}"""
REMOVE = "mutation ($id: UUID!) { likeRemove(productId: $id) }"


@pytest.fixture
def guest(graphql: GraphQL, firebase: FirebaseKit) -> tuple[str, User]:
    uid = new_uid()
    token = firebase.token(uid=uid)
    graphql("mutation { startSession { id } }", token=token)
    return token, User.objects.get(external_auth_id=uid)


@pytest.mark.usefixtures("firebase")
def test_a_guest_sees_their_likes_and_can_take_one_back(
    graphql: GraphQL, guest: tuple[str, User]
) -> None:
    token, user = guest
    item = CatalogItemFactory.create(title="Linen shirt")
    act(user, item)
    page = graphql(LIKED, token=token)["data"]["likedProducts"]
    assert [(entry["product"]["id"], entry["product"]["title"]) for entry in page] == [
        (str(item.pk), "Linen shirt")
    ]
    assert page[0]["cursor"] and page[0]["likedAt"]
    assert graphql(REMOVE, {"id": str(item.pk)}, token=token) == {"data": {"likeRemove": True}}
    assert graphql(LIKED, token=token)["data"]["likedProducts"] == []


@pytest.mark.usefixtures("firebase")
def test_you_must_be_signed_in(graphql: GraphQL) -> None:
    body = graphql(LIKED)
    assert body["errors"][0]["extensions"]["code"] == "unauthenticated"


@pytest.mark.usefixtures("firebase")
def test_a_bigger_page_costs_no_more_queries(graphql: GraphQL, guest: tuple[str, User]) -> None:
    token, user = guest

    def queries_for_page() -> int:
        # Warm up first: a cold identity cache adds a user lookup that has nothing to do with
        # the size of the page.
        graphql(LIKED, token=token)
        with CaptureQueriesContext(connection) as queries:
            assert "errors" not in graphql(LIKED, token=token)
        return len(queries)

    act(user, VendorCatalogItemFactory.create(in_stock=True))
    one = queries_for_page()
    for _ in range(4):
        act(user, VendorCatalogItemFactory.create(in_stock=True))
    assert queries_for_page() == one
