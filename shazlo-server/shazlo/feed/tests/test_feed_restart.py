"""The "Start swiping again" button (feedRestart): swiped products may come back to the feed."""

import uuid

import pytest

from conftest import GraphQL
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import VendorCatalogItemFactory
from shazlo.feed.models import SwipeEvent
from shazlo.feed.selectors import liked_products
from shazlo.feed.services import SwipeData, feed_get, feed_restart, swipe_record
from shazlo.users.models import User, UserProfile
from shazlo.users.services import user_create_guest

pytestmark = pytest.mark.django_db


@pytest.fixture
def user() -> User:
    return user_create_guest()


def shelf(count: int) -> list[CatalogItem]:
    return [
        VendorCatalogItemFactory.create(feed_eligible=True, in_stock=True) for _ in range(count)
    ]


def swipe(user: User, item: CatalogItem, action: str = SwipeEvent.Action.DISLIKE) -> None:
    swipe_record(
        user,
        SwipeData(
            product_id=item.pk, action=SwipeEvent.Action(action), client_event_id=uuid.uuid4()
        ),
    )


def in_feed(user: User) -> set[uuid.UUID]:
    return {item.pk for item in feed_get(user).items}


def test_after_seeing_everything_a_restart_brings_the_products_back(user: User) -> None:
    items = shelf(3)
    for item in items:
        swipe(user, item)
    assert in_feed(user) == set()
    feed_restart(user)
    assert in_feed(user) == {item.pk for item in items}


def test_a_product_swiped_after_the_restart_is_hidden_again(user: User) -> None:
    first, second = shelf(2)
    swipe(user, first)
    swipe(user, second)
    feed_restart(user)
    swipe(user, first)
    assert in_feed(user) == {second.pk}


def test_restarting_twice_brings_back_what_was_swiped_in_between(user: User) -> None:
    (item,) = shelf(1)
    swipe(user, item)
    feed_restart(user)
    swipe(user, item)
    assert in_feed(user) == set()
    feed_restart(user)
    assert in_feed(user) == {item.pk}


def test_a_restart_before_any_swipe_changes_nothing(user: User) -> None:
    items = shelf(2)
    feed_restart(user)
    assert UserProfile.objects.get(user=user).feed_restart_after_swipe_id is None
    assert in_feed(user) == {item.pk for item in items}


def test_one_persons_restart_does_not_bring_back_anothers_swipes(user: User) -> None:
    other = user_create_guest()
    (item,) = shelf(1)
    swipe(user, item)
    swipe(other, item)
    feed_restart(other)
    assert in_feed(user) == set()
    assert in_feed(other) == {item.pk}


def test_the_liked_list_stays_as_it_was(user: User) -> None:
    (item,) = shelf(1)
    swipe(user, item, SwipeEvent.Action.LIKE)
    feed_restart(user)
    assert [like.product.pk for like in liked_products(user)] == [item.pk]


@pytest.mark.usefixtures("firebase")
def test_a_guest_can_start_again_through_the_endpoint(
    graphql: GraphQL, firebase: FirebaseKit
) -> None:
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    (item,) = shelf(1)
    swipe_input = {
        "productId": str(item.pk),
        "action": "DISLIKE",
        "clientEventId": str(uuid.uuid4()),
    }
    graphql(
        "mutation ($i: SwipeInput!) { swipeRecord(input: $i) }", {"i": swipe_input}, token=token
    )
    feed = "{ feed(input: {}) { products { id } } }"
    assert graphql(feed, token=token)["data"]["feed"]["products"] == []
    assert graphql("mutation { feedRestart }", token=token) == {"data": {"feedRestart": True}}
    assert graphql(feed, token=token)["data"]["feed"]["products"] == [{"id": str(item.pk)}]
