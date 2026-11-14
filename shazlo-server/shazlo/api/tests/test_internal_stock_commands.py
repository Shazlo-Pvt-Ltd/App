"""Stock counts from the vendor-admin service: one variant, and many at once."""

import uuid
from typing import Any

import pytest
from django.test import Client

from shazlo.api.tests.internal_support import (
    ADMIN,
    VENDOR_USER,
    as_vendor,
    assert_matches_contract,
    command,
)
from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.orders.models import Inventory
from shazlo.orders.tests.support import make_serviceable, place_order, shop

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]

BULK = "/internal/v1/inventory/bulk"


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def stocked(on_hand: int = 10) -> tuple[uuid.UUID, uuid.UUID, int]:
    """A variant with stock: its vendor, its id and its current version."""
    product, variant_id = shop(stock=on_hand)
    assert product.vendor_id is not None
    return product.vendor_id, variant_id, Inventory.objects.get(pk=variant_id).version


def put(
    client: Client, variant_id: uuid.UUID, payload: dict[str, Any], *, actor: str = VENDOR_USER
) -> Any:
    return command(client, "PUT", f"/internal/v1/inventory/{variant_id}", payload, actor=actor)


def code_of(response: Any) -> str:
    return str(response.json()["extra"]["code"])


def row_of(variant_id: uuid.UUID) -> Inventory:
    return Inventory.objects.get(pk=variant_id)


# --- one variant -----------------------------------------------------------------------------


def test_a_vendor_user_counts_its_own_stock(client: Client) -> None:
    vendor, variant_id, version = stocked(10)
    response = put(client, variant_id, as_vendor(vendor, on_hand=25, expected_version=version))
    assert response.status_code == 200, response.content
    body = response.json()
    assert (body["on_hand"], body["reserved"], body["available"]) == (25, 0, 25)
    assert body["version"] == version + 1
    assert_matches_contract("InventoryState", body)


def test_available_is_what_is_not_reserved(client: Client) -> None:
    order, variant_id = place_order(quantity=3, stock=10)
    row = row_of(variant_id)
    response = put(
        client, variant_id, as_vendor(order.vendor_id, on_hand=8, expected_version=row.version)
    )
    body = response.json()
    assert (body["on_hand"], body["reserved"], body["available"]) == (8, 3, 5)


def test_an_admin_may_count_without_naming_a_vendor(client: Client) -> None:
    _, variant_id, version = stocked()
    response = put(client, variant_id, {"on_hand": 4, "expected_version": version}, actor=ADMIN)
    assert response.status_code == 200
    assert row_of(variant_id).on_hand == 4


def test_a_vendor_user_must_say_which_vendor_it_is(client: Client) -> None:
    _, variant_id, version = stocked()
    response = put(client, variant_id, {"on_hand": 4, "expected_version": version})
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert row_of(variant_id).on_hand == 10


def test_another_vendors_stock_looks_missing_and_is_not_touched(client: Client) -> None:
    _, variant_id, version = stocked()
    response = put(client, variant_id, as_vendor(uuid.uuid4(), on_hand=0, expected_version=version))
    assert (response.status_code, code_of(response)) == (404, "not_found")
    assert row_of(variant_id).on_hand == 10


def test_a_count_made_from_an_old_screen_is_refused_with_the_current_version(
    client: Client,
) -> None:
    vendor, variant_id, version = stocked()
    response = put(client, variant_id, as_vendor(vendor, on_hand=99, expected_version=version - 1))
    assert (response.status_code, code_of(response)) == (409, "stale_version")
    assert response.json()["extra"]["version"] == version
    assert row_of(variant_id).on_hand == 10


def test_the_count_cannot_go_below_what_is_reserved(client: Client) -> None:
    order, variant_id = place_order(quantity=3, stock=10)
    version = row_of(variant_id).version
    response = put(
        client, variant_id, as_vendor(order.vendor_id, on_hand=2, expected_version=version)
    )
    assert (response.status_code, code_of(response)) == (409, "below_reserved")
    assert response.json()["extra"]["reserved"] == 3


def test_an_unknown_variant_is_not_found(client: Client) -> None:
    response = put(client, uuid.uuid4(), as_vendor(uuid.uuid4(), on_hand=1, expected_version=0))
    assert (response.status_code, code_of(response)) == (404, "not_found")


def test_the_first_count_of_a_new_variant_creates_its_stock(client: Client) -> None:
    v = variant()
    product = VendorCatalogItemFactory.create(variants=[v])
    variant_id = uuid.UUID(v["id"])
    response = put(
        client,
        variant_id,
        as_vendor(product.vendor_id, on_hand=6, expected_version=0),  # type: ignore[arg-type]
    )
    assert response.status_code == 200, response.content
    assert (row_of(variant_id).on_hand, response.json()["version"]) == (6, 1)


@pytest.mark.parametrize("on_hand", [-1, "5", 5.5, None, True, 100_001])
def test_a_count_must_be_a_whole_number_in_range(client: Client, on_hand: Any) -> None:
    vendor, variant_id, version = stocked()
    response = put(client, variant_id, as_vendor(vendor, on_hand=on_hand, expected_version=version))
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert row_of(variant_id).on_hand == 10


@pytest.mark.parametrize("expected_version", [None, -1, "1", 1.5])
def test_the_version_the_caller_saw_is_required_and_whole(
    client: Client, expected_version: Any
) -> None:
    vendor, variant_id, _ = stocked()
    payload = as_vendor(vendor, on_hand=5)
    if expected_version is not None:
        payload["expected_version"] = expected_version
    response = put(client, variant_id, payload)
    assert (response.status_code, code_of(response)) == (422, "validation_error")


# --- many at once ----------------------------------------------------------------------------


def bulk(client: Client, payload: dict[str, Any], *, key: str | None = "b-1") -> Any:
    return command(client, "POST", BULK, payload, actor=VENDOR_USER, key=key)


def test_many_counts_are_set_in_one_call_and_each_answers_for_itself(client: Client) -> None:
    vendor, first, v1 = stocked(10)
    product, second = shop(stock=10, vendor_id=vendor)
    v2 = row_of(second).version
    response = bulk(
        client,
        as_vendor(
            vendor,
            rows=[
                {"variant_id": str(first), "on_hand": 20, "expected_version": v1},
                {"variant_id": str(second), "on_hand": 30, "expected_version": v2},
            ],
        ),
    )
    assert response.status_code == 200, response.content
    results = response.json()["results"]
    assert [r["ok"] for r in results] == [True, True]
    assert [r["state"]["on_hand"] for r in results] == [20, 30]
    for result in results:
        assert_matches_contract("InventoryRowResult", result)
    assert (row_of(first).on_hand, row_of(second).on_hand) == (20, 30)


def test_a_row_that_fails_is_reported_and_the_others_still_apply(client: Client) -> None:
    vendor, good, version = stocked(10)
    stale = shop(stock=10, vendor_id=vendor)[1]
    unknown = uuid.uuid4()
    response = bulk(
        client,
        as_vendor(
            vendor,
            rows=[
                {"variant_id": str(stale), "on_hand": 5, "expected_version": 99},
                {"variant_id": str(unknown), "on_hand": 5, "expected_version": 0},
                {"variant_id": str(good), "on_hand": 7, "expected_version": version},
            ],
        ),
    )
    assert response.status_code == 200, response.content
    first, second, third = response.json()["results"]
    assert (first["ok"], first["code"], first["extra"]["version"]) == (False, "stale_version", 1)
    assert (second["ok"], second["code"]) == (False, "not_found")
    assert third["ok"] is True
    for result in (first, second, third):
        assert_matches_contract("InventoryRowResult", result)
    assert row_of(good).on_hand == 7
    assert row_of(stale).on_hand == 10  # the failed row changed nothing


def test_a_vendor_user_cannot_count_another_vendors_row_in_bulk(client: Client) -> None:
    vendor, _, _ = stocked()
    _, foreign, version = stocked()
    response = bulk(
        client,
        as_vendor(
            vendor,
            rows=[{"variant_id": str(foreign), "on_hand": 0, "expected_version": version}],
        ),
    )
    (result,) = response.json()["results"]
    assert (result["ok"], result["code"]) == (False, "not_found")
    assert row_of(foreign).on_hand == 10


def test_bulk_needs_an_idempotency_key(client: Client) -> None:
    vendor, variant_id, version = stocked()
    payload = as_vendor(
        vendor, rows=[{"variant_id": str(variant_id), "on_hand": 1, "expected_version": version}]
    )
    response = bulk(client, payload, key=None)
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert row_of(variant_id).on_hand == 10


@pytest.mark.parametrize("count", [0, 501])
def test_bulk_takes_between_one_and_five_hundred_rows(client: Client, count: int) -> None:
    vendor, _, _ = stocked()
    rows = [
        {"variant_id": str(uuid.uuid4()), "on_hand": 1, "expected_version": 0} for _ in range(count)
    ]
    response = bulk(client, as_vendor(vendor, rows=rows))
    assert (response.status_code, code_of(response)) == (422, "validation_error")


def test_sending_the_same_bulk_again_does_not_count_twice(client: Client) -> None:
    vendor, variant_id, version = stocked()
    payload = as_vendor(
        vendor, rows=[{"variant_id": str(variant_id), "on_hand": 3, "expected_version": version}]
    )
    first = bulk(client, payload)
    again = bulk(client, payload)
    assert (again.status_code, again.json()) == (200, first.json())
    assert row_of(variant_id).version == version + 1  # applied once
