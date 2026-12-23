"""swipeRecord, swipeEventsRecord and swipeRecordBatch through the real endpoint."""

import uuid
from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.core.rate_limit import Rule
from shazlo.feed.graphql import MAX_BATCH
from shazlo.feed.models import SwipeEvent

pytestmark = pytest.mark.django_db

ONE = "mutation ($input: SwipeInput!) { swipeRecord(input: $input) }"
MANY = "mutation ($inputs: [SwipeInput!]!) { swipeRecordBatch(inputs: $inputs) }"


def swipe_input(product_id: object, action: str = "LIKE", **extra: Any) -> dict[str, Any]:
    return {
        "productId": str(product_id),
        "action": action,
        "clientEventId": str(uuid.uuid4()),
        **extra,
    }


@pytest.fixture
def guest_token(graphql: GraphQL, firebase: FirebaseKit) -> str:
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    return token


def test_a_guest_can_swipe(graphql: GraphQL, guest_token: str) -> None:
    item = CatalogItemFactory.create()
    body = graphql(ONE, {"input": swipe_input(item.pk, dwellMs=900, position=2)}, token=guest_token)
    assert body == {"data": {"swipeRecord": True}}
    event = SwipeEvent.objects.get()
    assert (event.product_id, event.action, event.dwell_ms) == (item.pk, "like", 900)


def test_sending_the_same_swipe_twice_records_it_once(graphql: GraphQL, guest_token: str) -> None:
    item = CatalogItemFactory.create()
    variables = {"input": swipe_input(item.pk)}
    assert graphql(ONE, variables, token=guest_token)["data"]["swipeRecord"] is True
    assert graphql(ONE, variables, token=guest_token)["data"]["swipeRecord"] is True
    assert SwipeEvent.objects.count() == 1


def test_you_must_be_signed_in(graphql: GraphQL) -> None:
    item = CatalogItemFactory.create()
    body = graphql(ONE, {"input": swipe_input(item.pk)})
    assert body["errors"][0]["extensions"]["code"] == "unauthenticated"
    assert SwipeEvent.objects.count() == 0


def test_an_unknown_action_is_refused_by_the_schema(graphql: GraphQL, guest_token: str) -> None:
    item = CatalogItemFactory.create()
    body = graphql(ONE, {"input": swipe_input(item.pk, action="TELEPORT")}, token=guest_token)
    assert "errors" in body
    assert SwipeEvent.objects.count() == 0


def test_a_silly_dwell_time_is_a_validation_error(graphql: GraphQL, guest_token: str) -> None:
    item = CatalogItemFactory.create()
    body = graphql(ONE, {"input": swipe_input(item.pk, dwellMs=-5)}, token=guest_token)
    assert body["errors"][0]["extensions"]["code"] == "validation_error"


def test_a_batch_records_each_swipe_and_skips_products_that_are_gone(
    graphql: GraphQL, guest_token: str
) -> None:
    first, second = CatalogItemFactory.create(), CatalogItemFactory.create()
    inputs = [swipe_input(first.pk), swipe_input(uuid.uuid4()), swipe_input(second.pk, "DISLIKE")]
    assert graphql(MANY, {"inputs": inputs}, token=guest_token) == {
        "data": {"swipeRecordBatch": True}
    }
    assert SwipeEvent.objects.count() == 2


def test_a_batch_that_is_too_big_is_refused_whole(graphql: GraphQL, guest_token: str) -> None:
    item = CatalogItemFactory.create()
    inputs = [swipe_input(item.pk) for _ in range(MAX_BATCH + 1)]
    body = graphql(MANY, {"inputs": inputs}, token=guest_token)
    assert body["errors"][0]["extensions"]["code"] == "batch_too_large"
    assert SwipeEvent.objects.count() == 0


# --- swipeEventsRecord: a result for every swipe -----------------------------------------

EVENTS = """mutation ($inputs: [SwipeInput!]!) {
  swipeEventsRecord(inputs: $inputs) { results { clientEventId status code field } }
}"""


def record_events(graphql: GraphQL, token: str, inputs: list[dict[str, Any]]) -> Any:
    body = graphql(EVENTS, {"inputs": inputs}, token=token)
    assert "errors" not in body, body
    return body["data"]["swipeEventsRecord"]["results"]


def statuses(results: list[dict[str, Any]]) -> list[str]:
    return [result["status"] for result in results]


def test_each_swipe_gets_its_own_result_in_the_order_sent(
    graphql: GraphQL, guest_token: str
) -> None:
    kept, gone = CatalogItemFactory.create(), uuid.uuid4()
    inputs = [
        swipe_input(kept.pk),
        swipe_input(gone),
        swipe_input(kept.pk, dwellMs=-5),
        swipe_input(kept.pk, "DISLIKE"),
    ]
    results = record_events(graphql, guest_token, inputs)
    assert [r["clientEventId"] for r in results] == [i["clientEventId"] for i in inputs]
    assert statuses(results) == ["RECORDED", "SKIPPED", "INVALID", "RECORDED"]
    assert results[2] | {"clientEventId": None} == {
        "clientEventId": None,
        "status": "INVALID",
        "code": "validation_error",
        "field": "dwellMs",
    }
    assert results[0]["code"] is None and results[0]["field"] is None
    stored = set(SwipeEvent.objects.values_list("client_event_id", flat=True))
    assert stored == {uuid.UUID(inputs[0]["clientEventId"]), uuid.UUID(inputs[3]["clientEventId"])}


def test_a_hidden_product_is_skipped_and_not_stored(graphql: GraphQL, guest_token: str) -> None:
    hidden = CatalogItemFactory.create(status=CatalogItem.Status.HIDDEN)
    assert statuses(record_events(graphql, guest_token, [swipe_input(hidden.pk)])) == ["SKIPPED"]
    assert SwipeEvent.objects.count() == 0


def test_sending_a_batch_again_reports_what_was_kept_as_duplicate(
    graphql: GraphQL, guest_token: str
) -> None:
    """The app resends a batch whose answer it lost; nothing is stored twice."""
    item = CatalogItemFactory.create()
    inputs = [swipe_input(item.pk), swipe_input(uuid.uuid4()), swipe_input(item.pk, position=5000)]
    assert statuses(record_events(graphql, guest_token, inputs)) == [
        "RECORDED",
        "SKIPPED",
        "INVALID",
    ]
    assert statuses(record_events(graphql, guest_token, inputs)) == [
        "DUPLICATE",
        "SKIPPED",
        "INVALID",
    ]
    assert SwipeEvent.objects.count() == 1


def test_the_same_swipe_twice_in_one_batch_is_kept_once(graphql: GraphQL, guest_token: str) -> None:
    item = CatalogItemFactory.create()
    twice = swipe_input(item.pk)
    assert statuses(record_events(graphql, guest_token, [twice, twice])) == [
        "RECORDED",
        "DUPLICATE",
    ]


def test_another_persons_swipe_with_the_same_id_is_not_a_duplicate(
    graphql: GraphQL, firebase: FirebaseKit, guest_token: str
) -> None:
    item = CatalogItemFactory.create()
    same_id = swipe_input(item.pk)
    other = firebase.token()
    graphql("mutation { startSession { id } }", token=other)
    assert statuses(record_events(graphql, guest_token, [same_id])) == ["RECORDED"]
    assert statuses(record_events(graphql, other, [same_id])) == ["RECORDED"]
    assert SwipeEvent.objects.count() == 2


def test_an_empty_batch_has_no_results(graphql: GraphQL, guest_token: str) -> None:
    assert record_events(graphql, guest_token, []) == []


def test_a_batch_of_events_that_is_too_big_is_refused_whole(
    graphql: GraphQL, guest_token: str
) -> None:
    item = CatalogItemFactory.create()
    inputs = [swipe_input(item.pk) for _ in range(MAX_BATCH + 1)]
    body = graphql(EVENTS, {"inputs": inputs}, token=guest_token)
    assert body["errors"][0]["extensions"]["code"] == "batch_too_large"
    assert SwipeEvent.objects.count() == 0


@pytest.mark.usefixtures("rate_limits")
class TestRateLimit:
    @pytest.fixture(autouse=True)
    def tight_limit(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr("shazlo.feed.graphql.SWIPE_PER_USER", Rule("swipe_user", 2, 60))

    def test_too_many_swipes_in_a_minute_are_refused(
        self, graphql: GraphQL, guest_token: str
    ) -> None:
        item = CatalogItemFactory.create()
        for _ in range(2):
            graphql(ONE, {"input": swipe_input(item.pk)}, token=guest_token)
        body = graphql(ONE, {"input": swipe_input(item.pk)}, token=guest_token)
        assert body["errors"][0]["extensions"]["code"] == "rate_limited"
        assert SwipeEvent.objects.count() == 2

    def test_a_batch_counts_every_swipe_in_it(self, graphql: GraphQL, guest_token: str) -> None:
        item = CatalogItemFactory.create()
        inputs = [swipe_input(item.pk) for _ in range(3)]
        body = graphql(MANY, {"inputs": inputs}, token=guest_token)
        assert body["errors"][0]["extensions"]["code"] == "rate_limited"
        assert SwipeEvent.objects.count() == 0

    def test_a_batch_of_events_over_the_limit_is_refused_before_anything_is_stored(
        self, graphql: GraphQL, guest_token: str
    ) -> None:
        item = CatalogItemFactory.create()
        inputs = [swipe_input(item.pk) for _ in range(3)]
        body = graphql(EVENTS, {"inputs": inputs}, token=guest_token)
        assert body["errors"][0]["extensions"]["code"] == "rate_limited"
        assert SwipeEvent.objects.count() == 0
