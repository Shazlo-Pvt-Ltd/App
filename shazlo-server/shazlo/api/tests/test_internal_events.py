"""POST /internal/v1/events: the vendor portal publishes products, brand profiles and vendor news
to Core, signed its own way (contracts/publishing)."""

import copy
import json
import uuid
from pathlib import Path
from typing import Any

import pytest
from django.test import Client

from shazlo.api.tests.internal_support import post_published, published_headers
from shazlo.catalog.models import BrandProfile, CatalogItem, InboxEvent, VendorState
from shazlo.catalog.tests.test_events import (
    PRODUCT_ID,
    VENDOR_ID,
    WHEN,
    commission_changed,
    envelope,
    published,
)
from shazlo.orders.tests.parallel import in_parallel

URL = "/internal/v1/events"
CONTRACTS = Path(__file__).resolve().parents[4] / "contracts"
CORE_EVENTS = CONTRACTS / "events"
PUBLISHING = CONTRACTS / "publishing"
VENDOR = VENDOR_ID

# The events the vendor portal publishes to Core, as its contract gives them, and the one Core
# proposed adding (vendor.commission_changed).
PUBLISHED_EXAMPLES = [
    *sorted((PUBLISHING / "examples").glob("*.json")),
    PUBLISHING / "proposed" / "vendor.commission_changed.example.json",
]

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]


def status(version: int, value: str = "suspended", vendor: uuid.UUID = VENDOR) -> dict[str, Any]:
    payload = {"vendor_id": str(vendor), "status": value, "changed_at": WHEN}
    return envelope(payload, "vendor.status_changed", version=version)


def core_example(event_type: str) -> dict[str, Any]:
    """The payload example of one of the events Core sends (contracts/events)."""
    schema_path = CORE_EVENTS / f"{event_type}.schema.json"
    return json.loads(schema_path.read_text(encoding="utf-8"))["examples"][0]


def example(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


# --- what the answer says -------------------------------------------------------------------


def test_a_signed_event_is_accepted_and_applied(client: Client) -> None:
    event = status(1)
    response = post_published(client, event)
    assert response.status_code == 200
    assert response.json() == {"event_id": event["event_id"], "status": "accepted"}
    assert VendorState.objects.get(pk=VENDOR).status == "suspended"


def test_the_same_event_again_is_a_duplicate_and_changes_nothing(client: Client) -> None:
    event = status(1)
    assert post_published(client, event).json()["status"] == "accepted"
    again = post_published(client, event)
    assert again.status_code == 200
    assert again.json() == {"event_id": event["event_id"], "status": "duplicate"}
    assert InboxEvent.objects.count() == 1


def test_a_different_event_under_a_used_event_id_is_a_409_and_changes_nothing(
    client: Client,
) -> None:
    first = status(1)
    assert post_published(client, first).status_code == 200
    reused = status(2, "approved") | {"event_id": first["event_id"]}
    response = post_published(client, reused)
    assert response.status_code == 409
    assert response.json()["extra"] == {
        "code": "idempotency_conflict",
        "eventId": first["event_id"],
    }
    assert VendorState.objects.get(pk=VENDOR).status == "suspended"


def test_an_event_that_is_not_newer_is_stale(client: Client) -> None:
    post_published(client, status(2))
    response = post_published(client, status(1, "approved"))
    assert response.status_code == 200
    assert response.json()["status"] == "stale"
    assert VendorState.objects.get(pk=VENDOR).status == "suspended"


# --- what it refuses ------------------------------------------------------------------------


def test_an_unsigned_event_changes_nothing(client: Client) -> None:
    event = status(1)
    body = json.dumps(event).encode()
    response = client.post(
        URL, data=body, content_type="application/json", HTTP_IDEMPOTENCY_KEY=event["event_id"]
    )
    assert response.status_code == 401
    assert not VendorState.objects.exists()


def test_an_event_changed_after_signing_is_refused(client: Client) -> None:
    event = status(1, "approved")
    signed_for = json.dumps(event).encode()
    sent = signed_for.replace(b"approved", b"suspended")
    headers = published_headers(signed_for, event_id=event["event_id"])
    response = client.post(URL, data=sent, content_type="application/json", **headers)
    assert response.status_code == 401
    assert not VendorState.objects.exists()


@pytest.mark.parametrize("key", [None, "", "not-a-uuid", str(uuid.uuid4())])
def test_an_idempotency_key_that_is_not_the_event_id_is_refused_naming_the_header(
    client: Client, key: str | None
) -> None:
    """The contract sends `Idempotency-Key` equal to the body's `event_id`; anything else is a
    broken sender, refused rather than guessed at."""
    event = status(1)
    body = json.dumps(event).encode()
    headers = published_headers(body, event_id=key)
    response = client.post(URL, data=body, content_type="application/json", **headers)
    assert response.status_code == 422
    extra = response.json()["extra"]
    assert extra["code"] == "validation_error"
    assert "Idempotency-Key" in extra["fields"]
    assert not InboxEvent.objects.exists()


@pytest.mark.parametrize("event_type", ["order.placed", "payment.captured", "customer.deleted"])
def test_an_event_that_flows_the_other_way_is_refused(client: Client, event_type: str) -> None:
    """Core sends these; it does not accept them. Accepting them would let a caller write order
    facts into Core."""
    # The envelope is well formed (any aggregate will do): the type alone is what is refused.
    event = envelope(core_example(event_type), event_type)
    event["aggregate"] = {"type": "vendor", "id": str(VENDOR)}
    response = post_published(client, event)
    assert response.status_code == 422
    assert response.json()["extra"]["code"] == "unknown_event_type"


@pytest.mark.parametrize("event_type", ["order.teleported", "product.updated"])
def test_an_event_of_a_type_the_contract_does_not_define_is_refused(
    client: Client, event_type: str
) -> None:
    response = post_published(client, envelope(published(), event_type))
    assert response.status_code == 422
    assert response.json()["extra"]["code"] == "unknown_event_type"


def test_a_bad_payload_is_refused_naming_the_problem_and_stores_nothing(client: Client) -> None:
    event = status(1)
    del event["payload"]["status"]
    response = post_published(client, event)
    assert response.status_code == 422
    extra = response.json()["extra"]
    assert extra["code"] == "invalid_event"
    assert any("status" in problem for problem in extra["problems"])
    assert not InboxEvent.objects.exists()


def test_an_aggregate_that_does_not_name_the_payloads_subject_is_refused(client: Client) -> None:
    for aggregate in (
        {"type": "product", "id": str(VENDOR)},  # the wrong kind for a vendor event
        {"type": "vendor", "id": str(uuid.uuid4())},  # another vendor
    ):
        response = post_published(client, status(1) | {"aggregate": aggregate})
        assert response.status_code == 422
        assert response.json()["extra"]["code"] == "invalid_event"
    assert not InboxEvent.objects.exists()


def _broken_envelopes() -> dict[str, Any]:
    good = status(1)

    def without(key: str) -> dict[str, Any]:
        broken = copy.deepcopy(good)
        del broken[key]
        return broken

    return {
        "no event id": without("event_id"),
        "no type": without("type"),
        "no version": without("version"),
        "no aggregate": without("aggregate"),
        "no payload": without("payload"),
        "no producer": without("producer"),
        "an event id that is not a uuid": {**good, "event_id": "evt-1"},
        "sent by core": {**good, "producer": "core"},
        "sent by the old vendor-admin name": {**good, "producer": "vendor"},
        "version 0": {**good, "version": 0},
        "a version that is not a whole number": {**good, "version": 1.5},
        "an aggregate of a kind nobody publishes": {
            **good,
            "aggregate": {"type": "order", "id": str(VENDOR)},
        },
        "an aggregate id that is not a uuid": {
            **good,
            "aggregate": {"type": "vendor", "id": "v-1"},
        },
        "a payload that is not an object": {**good, "payload": [1, 2]},
        "a time that is not a time": {**good, "occurred_at": "yesterday"},
        "not an object at all": [good],
    }


@pytest.mark.parametrize("body", _broken_envelopes().values(), ids=_broken_envelopes().keys())
def test_a_broken_envelope_is_refused_as_a_validation_error(client: Client, body: Any) -> None:
    event_id = body.get("event_id") if isinstance(body, dict) else None
    # The key the sender would have sent; with no event id at all, any well formed one.
    key = str(event_id or uuid.uuid4())
    response = post_published(client, body, event_id=key)
    assert response.status_code == 422
    assert response.json()["extra"]["code"] == "validation_error"
    assert not InboxEvent.objects.exists()


def test_a_broken_envelope_names_the_field_that_is_wrong(client: Client) -> None:
    """The vendor portal's team has only this answer to debug with, so it must say which field."""
    response = post_published(client, status(1) | {"producer": "core", "version": 0})
    problems = response.json()["extra"]["problems"]
    assert any("producer" in problem for problem in problems), problems
    assert any("version" in problem for problem in problems), problems


def test_a_body_that_is_not_json_is_refused(client: Client) -> None:
    raw = b"this is not json"
    headers = published_headers(raw, event_id=str(uuid.uuid4()))
    response = client.post(URL, data=raw, content_type="application/json", **headers)
    assert response.status_code == 422
    assert response.json()["extra"]["code"] == "validation_error"


# --- the contract ---------------------------------------------------------------------------


@pytest.mark.parametrize("path", PUBLISHED_EXAMPLES, ids=lambda path: path.name)
def test_every_example_in_the_publishing_contract_is_accepted(client: Client, path: Path) -> None:
    """The contract's own examples are what the vendor portal's team will copy. They must work."""
    response = post_published(client, example(path))
    assert response.status_code == 200, response.content
    assert response.json()["status"] in {"accepted", "stale"}


def test_the_contract_examples_together_put_a_product_on_sale(client: Client) -> None:
    """The brand profile, the rate and the product from the examples: the product appears with
    its brand's name and can be bought."""
    for name in ("brand_profile.published", "product.published"):
        post_published(client, example(PUBLISHING / "examples" / f"{name}.json"))
    post_published(client, example(PUBLISHED_EXAMPLES[-1]))
    product = example(PUBLISHING / "examples" / "product.published.json")["payload"]
    item = CatalogItem.objects.get(pk=product["product_id"])
    assert (item.title, item.vendor_id) == (product["title"], uuid.UUID(product["vendor_id"]))
    brand = BrandProfile.objects.get(pk=product["vendor_id"])
    assert (item.status, item.vendor_name) == ("approved", brand.brand_name)
    assert item.commission_bps is not None


def test_a_product_from_a_vendor_without_a_brand_profile_is_kept_out_of_sight(
    client: Client,
) -> None:
    assert post_published(client, envelope(published())).json()["status"] == "accepted"
    assert CatalogItem.objects.get(pk=PRODUCT_ID).status == "awaiting_profile"


# --- at the same moment ---------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_the_same_event_delivered_twice_at_once_is_applied_once() -> None:
    event = status(1)

    def deliver() -> str:
        return str(post_published(Client(), event).json()["status"])

    results = in_parallel([deliver, deliver])
    assert sorted(results) == ["accepted", "duplicate"], results
    assert InboxEvent.objects.count() == 1


@pytest.mark.django_db(transaction=True)
@pytest.mark.parametrize("round_number", range(3))
def test_events_racing_for_a_brand_new_vendor_all_succeed_and_the_newest_wins(
    round_number: int,
) -> None:
    """Two vendor events arrive together for a vendor Core has never heard of. Both try to create
    its row; one must not fail with a database error, and the higher version must win."""
    vendor = uuid.uuid4()

    def send(version: int, value: str) -> Any:
        return post_published(Client(), status(version, value, vendor))

    results = in_parallel([lambda: send(1, "suspended"), lambda: send(2, "approved")])
    assert [r.status_code for r in results] == [200, 200], [r.content for r in results]
    state = VendorState.objects.get(pk=vendor)
    assert (state.status, state.status_version) == ("approved", 2)


@pytest.mark.django_db(transaction=True)
def test_a_status_and_a_commission_event_racing_for_a_new_vendor_both_land() -> None:
    vendor = uuid.uuid4()

    def status_event() -> Any:
        return post_published(Client(), status(1, "suspended", vendor))

    def commission_event() -> Any:
        return post_published(Client(), commission_changed(1100, version=1, vendor_id=vendor))

    results = in_parallel([status_event, commission_event])
    assert [r.status_code for r in results] == [200, 200], [r.content for r in results]
    state = VendorState.objects.get(pk=vendor)
    assert (state.status, state.commission_bps) == ("suspended", 1100)
