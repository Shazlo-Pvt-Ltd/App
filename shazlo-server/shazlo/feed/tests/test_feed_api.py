"""The `feed` query through the real endpoint."""

import uuid
from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import (
    ProductEmbeddingFactory,
    VendorCatalogItemFactory,
    unit_vector,
)
from shazlo.core.rate_limit import Rule

pytestmark = pytest.mark.django_db

FEED = """
query ($input: FeedInput!) {
  feed(input: $input) {
    slateId category explanation
    products { id title gender }
  }
}
"""


@pytest.fixture
def guest_token(graphql: GraphQL, firebase: FirebaseKit) -> str:
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    return token


def stock(count: int, **fields: Any) -> list[CatalogItem]:
    items = []
    for position in range(count):
        item = VendorCatalogItemFactory.create(feed_eligible=True, in_stock=True, **fields)
        ProductEmbeddingFactory.create(product=item, embedding=unit_vector(position))
        items.append(item)
    return items


def test_a_guest_gets_a_feed_with_no_input_at_all(graphql: GraphQL, guest_token: str) -> None:
    stock(12)
    body = graphql(FEED, {"input": {}}, token=guest_token)
    feed = body["data"]["feed"]
    assert len(feed["products"]) == 10
    assert uuid.UUID(feed["slateId"])
    assert feed["explanation"]


def test_the_filters_in_the_input_are_applied(graphql: GraphQL, guest_token: str) -> None:
    stock(3, gender=CatalogItem.Gender.WOMEN)
    mens = stock(2, gender=CatalogItem.Gender.MEN, category_slug="shirts", category_name="Shirts")
    body = graphql(
        FEED,
        {"input": {"gender": "MEN", "categories": ["shirts"], "maxPricePaise": 100000}},
        token=guest_token,
    )
    assert {p["id"] for p in body["data"]["feed"]["products"]} == {str(i.pk) for i in mens}


def test_a_swipe_changes_the_next_feed(graphql: GraphQL, guest_token: str) -> None:
    items = stock(4)
    seen = items[0]
    graphql(
        "mutation ($input: SwipeInput!) { swipeRecord(input: $input) }",
        {
            "input": {
                "productId": str(seen.pk),
                "action": "LIKE",
                "clientEventId": str(uuid.uuid4()),
            }
        },
        token=guest_token,
    )
    body = graphql(FEED, {"input": {}}, token=guest_token)
    assert str(seen.pk) not in {p["id"] for p in body["data"]["feed"]["products"]}


def test_you_must_be_signed_in(graphql: GraphQL) -> None:
    body = graphql(FEED, {"input": {}})
    assert body["errors"][0]["extensions"]["code"] == "unauthenticated"


def test_a_backwards_price_range_is_a_validation_error(graphql: GraphQL, guest_token: str) -> None:
    body = graphql(FEED, {"input": {"minPricePaise": 900, "maxPricePaise": 100}}, token=guest_token)
    assert body["errors"][0]["extensions"]["code"] == "validation_error"


def test_an_unknown_gender_is_refused_by_the_schema(graphql: GraphQL, guest_token: str) -> None:
    assert "errors" in graphql(FEED, {"input": {"gender": "ROBOTS"}}, token=guest_token)


@pytest.mark.usefixtures("rate_limits")
def test_too_many_feed_calls_in_a_minute_are_refused(
    graphql: GraphQL, guest_token: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("shazlo.feed.graphql.FEED_PER_USER", Rule("feed_user", 2, 60))
    for _ in range(2):
        graphql(FEED, {"input": {}}, token=guest_token)
    body = graphql(FEED, {"input": {}}, token=guest_token)
    assert body["errors"][0]["extensions"]["code"] == "rate_limited"
