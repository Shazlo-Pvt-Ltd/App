"""POST /internal/v1/events: the vendor-admin service tells Core about products and vendors."""

import copy
import json
import uuid
from pathlib import Path
from typing import Any

import pytest
from django.test import Client

from shazlo.api.tests.internal_support import post_signed, signed_headers
from shazlo.catalog.models import CatalogItem, InboxEvent, VendorState
from shazlo.orders.tests.parallel import in_parallel

URL = "/internal/v1/events"
CONTRACT_EVENTS = Path(__file__).resolve().parents[4] / "contracts" / "events"
VENDOR = uuid.UUID("22222222-2222-2222-2222-222222222222")

# Events the vendor-admin service sends to Core. The rest of the contract flows the other way.
INBOUND = [
    "product.published",
    "product.updated",
    "product.unpublished",
    "vendor.status_changed",
    "vendor.commission_changed",
]

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]


def envelope(event_type: str, payload: dict[str, Any], **changes: Any) -> dict[str, Any]:
    return {
        "event_id": str(uuid.uuid4()),
        "type": event_type,
        "version": 1,
        "occurred_at": "2026-11-12T09:30:00+05:30",
        "producer": "vendor",
        **changes,
        "payload": payload,
    }


def status(version: int, value: str = "suspended") -> dict[str, Any]:
    return {"vendor_id": str(VENDOR), "status": value, "version": version}


def contract_example(event_type: str) -> dict[str, Any]:
    schema_path = CONTRACT_EVENTS / f"{event_type}.schema.json"
    return json.loads(schema_path.read_text(encoding="utf-8"))["examples"][0]


# --- what the answer says -------------------------------------------------------------------


def test_a_signed_event_is_accepted_and_applied(client: Client) -> None:
    response = post_signed(client, URL, envelope("vendor.status_changed", status(1)))
    assert response.status_code == 200
    assert response.json() == {"status": "accepted"}
    assert VendorState.objects.get(pk=VENDOR).status == "suspended"


def test_the_same_event_again_is_a_duplicate_and_changes_nothing(client: Client) -> None:
    event = envelope("vendor.status_changed", status(1))
    assert post_signed(client, URL, event).json() == {"status": "accepted"}
    again = post_signed(client, URL, event)
    assert again.status_code == 200
    assert again.json() == {"status": "duplicate"}
    assert InboxEvent.objects.count() == 1


def test_an_event_that_is_not_newer_is_stale(client: Client) -> None:
    post_signed(client, URL, envelope("vendor.status_changed", status(2)))
    response = post_signed(client, URL, envelope("vendor.status_changed", status(1, "approved")))
    assert response.status_code == 200
    assert response.json() == {"status": "stale"}
    assert VendorState.objects.get(pk=VENDOR).status == "suspended"


# --- what it refuses ------------------------------------------------------------------------


def test_an_unsigned_event_changes_nothing(client: Client) -> None:
    body = json.dumps(envelope("vendor.status_changed", status(1))).encode()
    response = client.post(URL, data=body, content_type="application/json")
    assert response.status_code == 401
    assert not VendorState.objects.exists()


def test_an_event_changed_after_signing_is_refused(client: Client) -> None:
    signed_for = json.dumps(envelope("vendor.status_changed", status(1, "approved"))).encode()
    sent = signed_for.replace(b"approved", b"suspended")
    headers = signed_headers(signed_for, method="POST", path=URL)  # signed now, over the original
    response = client.post(URL, data=sent, content_type="application/json", **headers)
    assert response.status_code == 401
    assert not VendorState.objects.exists()


@pytest.mark.parametrize("event_type", ["order.placed", "payment.captured", "customer.deleted"])
def test_an_event_that_flows_the_other_way_is_refused(client: Client, event_type: str) -> None:
    """Core sends these; it does not accept them. Accepting them would let a caller write order
    facts into Core."""
    response = post_signed(client, URL, envelope(event_type, contract_example(event_type)))
    assert response.status_code == 422
    assert response.json()["extra"]["code"] == "unknown_event_type"


def test_an_event_of_a_type_nobody_defined_is_refused(client: Client) -> None:
    response = post_signed(client, URL, envelope("order.teleported", {}))
    assert response.status_code == 422
    assert response.json()["extra"]["code"] == "unknown_event_type"


def test_a_bad_payload_is_refused_naming_the_problem_and_stores_nothing(client: Client) -> None:
    response = post_signed(
        client, URL, envelope("vendor.status_changed", {"vendor_id": str(VENDOR), "version": 1})
    )
    assert response.status_code == 422
    extra = response.json()["extra"]
    assert extra["code"] == "invalid_event"
    assert any("status" in problem for problem in extra["problems"])
    assert not InboxEvent.objects.exists()


def _broken_envelopes() -> dict[str, Any]:
    good = envelope("vendor.status_changed", status(1))

    def without(key: str) -> dict[str, Any]:
        broken = copy.deepcopy(good)
        del broken[key]
        return broken

    return {
        "no event id": without("event_id"),
        "no type": without("type"),
        "no payload": without("payload"),
        "no producer": without("producer"),
        "an event id that is not a uuid": {**good, "event_id": "evt-1"},
        "sent by core": {**good, "producer": "core"},
        "an envelope version core does not know": {**good, "version": 2},
        "a payload that is not an object": {**good, "payload": [1, 2]},
        "a time that is not a time": {**good, "occurred_at": "yesterday"},
        "not an object at all": [good],
    }


@pytest.mark.parametrize("body", _broken_envelopes().values(), ids=_broken_envelopes().keys())
def test_a_broken_envelope_is_refused_as_a_validation_error(client: Client, body: Any) -> None:
    response = post_signed(client, URL, body)
    assert response.status_code == 422
    assert response.json()["extra"]["code"] == "validation_error"
    assert not InboxEvent.objects.exists()


def test_a_broken_envelope_names_the_field_that_is_wrong(client: Client) -> None:
    """The vendor-admin team has only this answer to debug with, so it must say which field."""
    response = post_signed(
        client, URL, envelope("vendor.status_changed", status(1), producer="core", version=2)
    )
    problems = response.json()["extra"]["problems"]
    assert any("producer" in problem for problem in problems), problems
    assert any("version" in problem for problem in problems), problems


def test_a_body_that_is_not_json_is_refused(client: Client) -> None:
    raw = b"this is not json"
    response = client.post(URL, data=raw, content_type="application/json", **signed_headers(raw))
    assert response.status_code == 422
    assert response.json()["extra"]["code"] == "validation_error"


# --- the contract ---------------------------------------------------------------------------


@pytest.mark.parametrize("event_type", INBOUND)
def test_every_inbound_example_in_the_contract_is_accepted(client: Client, event_type: str) -> None:
    """The contract's own examples are what the vendor-admin team will copy. They must work."""
    response = post_signed(client, URL, envelope(event_type, contract_example(event_type)))
    assert response.status_code == 200, response.content
    assert response.json()["status"] in {"accepted", "stale"}


def test_a_published_product_from_the_contract_example_appears_in_the_catalog(
    client: Client,
) -> None:
    example = contract_example("product.published")
    post_signed(client, URL, envelope("product.published", example))
    item = CatalogItem.objects.get(pk=example["product_id"])
    assert (item.title, item.vendor_id) == (example["title"], uuid.UUID(example["vendor_id"]))


# --- at the same moment ---------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_the_same_event_delivered_twice_at_once_is_applied_once() -> None:
    event = envelope("vendor.status_changed", status(1))

    def deliver() -> str:
        return str(post_signed(Client(), URL, event).json()["status"])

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
        payload = {"vendor_id": str(vendor), "status": value, "version": version}
        return post_signed(Client(), URL, envelope("vendor.status_changed", payload))

    results = in_parallel([lambda: send(1, "suspended"), lambda: send(2, "approved")])
    assert [r.status_code for r in results] == [200, 200], [r.content for r in results]
    state = VendorState.objects.get(pk=vendor)
    assert (state.status, state.status_version) == ("approved", 2)


@pytest.mark.django_db(transaction=True)
def test_a_status_and_a_commission_event_racing_for_a_new_vendor_both_land() -> None:
    vendor = uuid.uuid4()

    def status_event() -> Any:
        payload = {"vendor_id": str(vendor), "status": "suspended", "version": 1}
        return post_signed(Client(), URL, envelope("vendor.status_changed", payload))

    def commission_event() -> Any:
        payload = {
            "vendor_id": str(vendor),
            "commission_bps": 1100,
            "effective_from": "2026-11-12T09:30:00+05:30",
            "version": 1,
        }
        return post_signed(Client(), URL, envelope("vendor.commission_changed", payload))

    results = in_parallel([status_event, commission_event])
    assert [r.status_code for r in results] == [200, 200], [r.content for r in results]
    state = VendorState.objects.get(pk=vendor)
    assert (state.status, state.commission_bps) == ("suspended", 1100)
