"""GET /internal/v1/versions and POST /internal/v1/resend: how the two services find out that
they disagree, and put it right."""

import base64
import json
import uuid
from typing import Any

import pytest
from django.test import Client

from shazlo.api.internal import reconcile
from shazlo.api.tests.internal_support import command, signed_headers
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Order, OutboxEvent
from shazlo.orders.selectors import VersionCursor
from shazlo.orders.tests.factories import InventoryFactory
from shazlo.orders.tests.support import make_serviceable, place_order
from shazlo.orders.transitions import order_confirm

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]

VERSIONS = "/internal/v1/versions"
RESEND = "/internal/v1/resend"
MAX_PAGES = 200  # a cursor that stalls fails the test instead of hanging it


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def get(client: Client, query: str = "") -> Any:
    return command(client, "GET", f"{VERSIONS}{query}", actor=None)


def code_of(response: Any) -> str:
    return str(response.json()["extra"]["code"])


def every_item(client: Client, query: str = "") -> list[dict[str, Any]]:
    """Follow the cursor to the end and return all rows."""
    items: list[dict[str, Any]] = []
    cursor = ""
    for _ in range(MAX_PAGES):
        suffix = f"{query}&cursor={cursor}" if query else f"?cursor={cursor}"
        page = get(client, suffix if cursor else query).json()
        items += page["items"]
        if page["next_cursor"] is None:
            return items
        cursor = page["next_cursor"]
    raise AssertionError("the cursor never reaches a last page")


# --- versions -----------------------------------------------------------------------------------


def test_an_empty_database_has_nothing_to_compare(client: Client) -> None:
    response = get(client)
    assert (response.status_code, response.json()) == (200, {"items": [], "next_cursor": None})


def test_orders_and_stock_are_listed_with_their_current_versions(client: Client) -> None:
    order, variant_id = place_order()
    order_confirm(order.pk)
    items = {(i["kind"], i["id"]): i["version"] for i in every_item(client)}
    assert items[("order", str(order.pk))] == 2
    assert ("inventory", str(variant_id)) in items


def test_one_kind_can_be_asked_for_alone(client: Client) -> None:
    place_order()
    assert {i["kind"] for i in every_item(client, "?kind=order")} == {"order"}
    assert {i["kind"] for i in every_item(client, "?kind=inventory")} == {"inventory"}
    assert {i["kind"] for i in every_item(client, "?kind=order,inventory")} == {
        "order",
        "inventory",
    }


@pytest.mark.parametrize("kind", ["orders", "order,payments", "x", "order;inventory"])
def test_an_unknown_kind_is_refused(client: Client, kind: str) -> None:
    response = get(client, f"?kind={kind}")
    assert (response.status_code, code_of(response)) == (422, "validation_error")


def test_pages_are_followed_with_the_cursor_until_the_last(
    client: Client, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(reconcile, "PAGE_SIZE", 2)
    for _ in range(3):
        place_order()
    InventoryFactory.create_batch(2)
    first = get(client).json()
    assert len(first["items"]) == 2 and first["next_cursor"] is not None
    walked = every_item(client)
    assert len(walked) == len({(i["kind"], i["id"]) for i in walked})  # no row twice
    monkeypatch.setattr(reconcile, "PAGE_SIZE", 1000)
    assert walked == every_item(client)  # the same rows whatever the page size


def _bad_cursors() -> dict[str, str]:
    def encode(raw: bytes) -> str:
        return base64.urlsafe_b64encode(raw).decode().rstrip("=")

    return {
        "not base64 at all": "!!!",
        "base64 of text that is not json": encode(b"hello"),
        "json that is not an object": encode(b"[1, 2]"),
        "a kind that does not exist": encode(
            json.dumps({"kind": "payment", "id": str(uuid.uuid4())}).encode()
        ),
        "an id that is not a uuid": encode(json.dumps({"kind": "order", "id": "7"}).encode()),
        "no id": encode(json.dumps({"kind": "order"}).encode()),
        # Valid JSON of the wrong shape: each of these used to be an AttributeError, a 500.
        "an empty object": encode(b"{}"),
        "null": encode(b"null"),
        "a string": encode(b'"abc"'),
        "a number": encode(b"123"),
        "an id that is a number": encode(json.dumps({"kind": "order", "id": 1}).encode()),
        "an id that is a list": encode(json.dumps({"kind": "order", "id": [1]}).encode()),
        "an id that is an object": encode(json.dumps({"kind": "order", "id": {"a": 1}}).encode()),
        "an id that is null": encode(json.dumps({"kind": "order", "id": None}).encode()),
        "a kind that is a list": encode(
            json.dumps({"kind": ["order"], "id": str(uuid.uuid4())}).encode()
        ),
        "a kind that is an object": encode(
            json.dumps({"kind": {}, "id": str(uuid.uuid4())}).encode()
        ),
        "bytes that are not utf-8": encode(b"\xff\xfe\xfd"),
        "a nul in the id": encode(json.dumps({"kind": "order", "id": "\u0000"}).encode()),
        "an empty cursor made of padding": "====",
    }


@pytest.mark.parametrize("cursor", _bad_cursors().values(), ids=_bad_cursors().keys())
def test_a_cursor_this_api_did_not_hand_out_is_refused(client: Client, cursor: str) -> None:
    response = get(client, f"?cursor={cursor}")
    assert (response.status_code, code_of(response)) == (422, "validation_error")


def test_a_deeply_nested_cursor_is_refused_not_a_500() -> None:
    """json.loads gives up on this with a RecursionError, which is not a ValueError."""
    raw = b"[" * 50_000 + b"]" * 50_000
    cursor = base64.urlsafe_b64encode(raw).decode().rstrip("=")
    with pytest.raises(ApplicationError) as error:
        reconcile._decode(cursor)
    assert error.value.extra["code"] == "validation_error"


@pytest.mark.parametrize(
    "query",
    [
        "?cursor=%00",
        "?cursor=" + "a" * 201,
        "?kind=%00",
        "?kind=" + "order," * 20,
        "?kind=order%00",
    ],
    ids=["nul in the cursor", "cursor too long", "nul in the kind", "kind too long", "nul after"],
)
def test_text_in_the_query_that_cannot_be_a_cursor_or_a_kind_is_refused(
    client: Client, query: str
) -> None:
    response = get(Client(raise_request_exception=False), query)
    assert (response.status_code, code_of(response)) == (422, "validation_error")


def test_a_cursor_longer_than_any_this_api_hands_out_is_refused_even_if_it_would_decode(
    client: Client,
) -> None:
    """Characters outside the base64 alphabet are skipped by the decoder, so padding a good cursor
    with newlines still decodes to it. Nothing this API hands out is that long."""
    good = reconcile._encode(VersionCursor(kind="order", id=uuid.uuid4()))
    assert get(client, f"?cursor={good}").status_code == 200
    response = get(client, f"?cursor={good}" + "%0A" * 200)
    assert (response.status_code, code_of(response)) == (422, "validation_error")


def test_the_versions_are_not_given_to_a_caller_without_a_valid_signature(
    client: Client,
) -> None:
    response = client.get(VERSIONS, **signed_headers(signature="0" * 64))
    assert response.status_code == 401


# --- resend ---------------------------------------------------------------------------------------


def resend(client: Client, payload: Any) -> Any:
    """A resend is a command: it names who asked and carries a key of its own."""
    actor = f"admin_user:{uuid.uuid4()}"
    return command(client, "POST", RESEND, payload, actor=actor, key=uuid.uuid4().hex)


def test_asking_for_orders_again_queues_a_fresh_snapshot_of_each(client: Client) -> None:
    first, _ = place_order()
    second, _ = place_order()
    before = {o.pk: o.version for o in (first, second)}
    response = resend(client, {"kind": "order", "ids": [str(first.pk), str(second.pk)]})
    assert response.status_code == 202, response.content
    assert response.json() == {"queued": 2}
    for order in (first, second):
        assert Order.objects.get(pk=order.pk).version == before[order.pk] + 1
        newest = OutboxEvent.objects.filter(aggregate_id=order.pk).order_by("created_at").last()
        assert newest is not None and newest.type == "order.placed"
        assert newest.payload["items"]  # the whole order, not a summary


def test_ids_that_match_no_order_are_ignored_and_not_counted(client: Client) -> None:
    order, _ = place_order()
    response = resend(client, {"kind": "order", "ids": [str(order.pk), str(uuid.uuid4())]})
    assert response.json() == {"queued": 1}


def test_an_id_sent_twice_is_resent_once(client: Client) -> None:
    order, _ = place_order()
    before = order.version
    response = resend(client, {"kind": "order", "ids": [str(order.pk), str(order.pk)]})
    assert response.json() == {"queued": 1}
    assert Order.objects.get(pk=order.pk).version == before + 1


def _bad_resends() -> dict[str, Any]:
    some = str(uuid.uuid4())
    return {
        "no ids": {"kind": "order", "ids": []},
        "more than two hundred ids": {
            "kind": "order",
            "ids": [str(uuid.uuid4()) for _ in range(201)],
        },
        "a kind other than order": {"kind": "inventory", "ids": [some]},
        "no kind": {"ids": [some]},
        "an id that is not a uuid": {"kind": "order", "ids": ["7"]},
        "ids that are not a list": {"kind": "order", "ids": some},
    }


@pytest.mark.parametrize("payload", _bad_resends().values(), ids=_bad_resends().keys())
def test_a_malformed_resend_is_refused_and_does_nothing(client: Client, payload: Any) -> None:
    order, _ = place_order()
    before = Order.objects.get(pk=order.pk).version
    response = resend(client, payload)
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert Order.objects.get(pk=order.pk).version == before


def test_exactly_two_hundred_ids_are_allowed(client: Client) -> None:
    response = resend(client, {"kind": "order", "ids": [str(uuid.uuid4()) for _ in range(200)]})
    assert (response.status_code, response.json()) == (202, {"queued": 0})
