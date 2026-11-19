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


# --- another vendor's stock looks exactly like stock that does not exist -------------------------


def test_another_vendors_stock_row_answers_exactly_like_a_variant_that_does_not_exist(
    client: Client,
) -> None:
    """The version check used to run first, so for a variant with no row at all the answer was a
    409 stale_version while another vendor's row said 404: the difference told a vendor which ids
    exist. Both are the same 404 now, whatever version the caller sends."""
    _, theirs, version = stocked()
    for expected_version in (0, 1, version, version + 5):
        asking = as_vendor(uuid.uuid4(), on_hand=5, expected_version=expected_version)
        foreign = put(client, theirs, asking)
        missing = put(client, uuid.uuid4(), asking)
        assert (foreign.status_code, foreign.json()) == (missing.status_code, missing.json())
        assert (foreign.status_code, code_of(foreign)) == (404, "not_found")
    assert row_of(theirs).on_hand == 10


def test_another_vendors_variant_with_no_stock_row_yet_looks_missing_too(client: Client) -> None:
    owner = VendorCatalogItemFactory.create(variants=[variant()])
    unstocked = uuid.UUID(owner.variants[0]["id"])
    asking = as_vendor(uuid.uuid4(), on_hand=5, expected_version=3)
    foreign = put(client, unstocked, asking)
    missing = put(client, uuid.uuid4(), asking)
    assert (foreign.status_code, foreign.json()) == (missing.status_code, missing.json())
    assert (foreign.status_code, code_of(foreign)) == (404, "not_found")
    assert not Inventory.objects.filter(pk=unstocked).exists()


def test_an_admin_asking_about_a_variant_that_does_not_exist_gets_not_found_whatever_the_version(
    client: Client,
) -> None:
    for expected_version in (0, 3):
        response = put(
            client, uuid.uuid4(), {"on_hand": 1, "expected_version": expected_version}, actor=ADMIN
        )
        assert (response.status_code, code_of(response)) == (404, "not_found")


def test_the_owner_of_a_variant_with_no_row_still_gets_the_first_count_rules(
    client: Client,
) -> None:
    product = VendorCatalogItemFactory.create(variants=[variant()])
    variant_id = uuid.UUID(product.variants[0]["id"])
    owner = product.vendor_id
    assert owner is not None
    wrong = put(client, variant_id, as_vendor(owner, on_hand=6, expected_version=3))
    assert (wrong.status_code, code_of(wrong)) == (409, "stale_version")
    assert wrong.json()["extra"]["version"] == 0
    assert not Inventory.objects.filter(pk=variant_id).exists()
    first = put(client, variant_id, as_vendor(owner, on_hand=6, expected_version=0))
    assert first.status_code == 200


def test_in_bulk_a_foreign_row_and_a_missing_row_have_the_same_result_code(client: Client) -> None:
    vendor, _, _ = stocked()
    _, foreign, version = stocked()
    owner = VendorCatalogItemFactory.create(variants=[variant()])
    unstocked = uuid.UUID(owner.variants[0]["id"])
    rows = [
        {"variant_id": str(foreign), "on_hand": 1, "expected_version": version},
        {"variant_id": str(unstocked), "on_hand": 1, "expected_version": 4},
        {"variant_id": str(uuid.uuid4()), "on_hand": 1, "expected_version": 4},
        {"variant_id": str(uuid.uuid4()), "on_hand": 1, "expected_version": 0},
    ]
    results = bulk(client, as_vendor(vendor, rows=rows)).json()["results"]
    assert [(r["ok"], r["code"]) for r in results] == [(False, "not_found")] * 4
    assert all("extra" not in r for r in results)
    assert row_of(foreign).on_hand == 10


def test_in_bulk_an_admin_gets_not_found_for_a_missing_variant_whatever_the_version(
    client: Client,
) -> None:
    rows = [{"variant_id": str(uuid.uuid4()), "on_hand": 1, "expected_version": 7}]
    response = command(client, "POST", BULK, {"rows": rows}, actor=ADMIN, key="b-admin")
    (result,) = response.json()["results"]
    assert (result["ok"], result["code"]) == (False, "not_found")


# --- bulk: one order for everything -----------------------------------------------------------


def test_bulk_results_come_back_in_the_callers_order_whatever_order_the_rows_are_applied_in(
    client: Client,
) -> None:
    vendor, first, _ = stocked(10)
    _, second = shop(stock=10, vendor_id=vendor)
    _, third = shop(stock=10, vendor_id=vendor)
    # Ask for them highest id first: the rows are applied lowest first, the answers are not.
    ordered = sorted([first, second, third], reverse=True)
    rows = [
        {"variant_id": str(v), "on_hand": 20 + i, "expected_version": 1}
        for i, v in enumerate(ordered)
    ]
    results = bulk(client, as_vendor(vendor, rows=rows)).json()["results"]
    assert [r["variant_id"] for r in results] == [str(v) for v in ordered]
    assert [r["state"]["on_hand"] for r in results] == [20, 21, 22]
    assert [row_of(v).on_hand for v in ordered] == [20, 21, 22]


def test_bulk_locks_every_row_once_in_ascending_order_before_it_changes_any(
    client: Client, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Checkout locks stock rows in ascending variant id order. A bulk call that took its rows in
    the caller's order, one at a time, could wait on a checkout that waits on it: a deadlock."""
    from shazlo.api.internal import stock_commands

    vendor, first, _ = stocked()
    _, second = shop(stock=10, vendor_id=vendor)
    _, third = shop(stock=10, vendor_id=vendor)
    ids = [first, second, third]
    seen: list[tuple[str, Any]] = []
    real_lock, real_set = stock_commands.stock_lock, stock_commands.stock_set

    def lock(variant_ids: Any, **kwargs: Any) -> Any:
        variant_ids = list(variant_ids)
        seen.append(("lock", variant_ids))
        return real_lock(variant_ids, **kwargs)

    def set_one(variant_id: uuid.UUID, *args: Any, **kwargs: Any) -> Any:
        seen.append(("set", variant_id))
        return real_set(variant_id, *args, **kwargs)

    monkeypatch.setattr(stock_commands, "stock_lock", lock)
    monkeypatch.setattr(stock_commands, "stock_set", set_one)
    rows = [
        {"variant_id": str(v), "on_hand": 5, "expected_version": 1}
        for v in sorted(ids, reverse=True)
    ]
    assert bulk(client, as_vendor(vendor, rows=rows)).status_code == 200
    assert [kind for kind, _ in seen] == ["lock", "set", "set", "set"]  # one lock, then the rows
    assert sorted(seen[0][1]) == sorted(ids)
    assert [v for kind, v in seen if kind == "set"] == sorted(ids)  # ascending, not as asked


def test_a_variant_listed_twice_refuses_the_whole_call_and_names_it(client: Client) -> None:
    vendor, first, version = stocked(10)
    _, second = shop(stock=10, vendor_id=vendor)
    rows = [
        {"variant_id": str(first), "on_hand": 20, "expected_version": version},
        {"variant_id": str(second), "on_hand": 30, "expected_version": 1},
        {"variant_id": str(first), "on_hand": 40, "expected_version": version},
    ]
    response = bulk(client, as_vendor(vendor, rows=rows))
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    assert any(str(first) in problem for problem in response.json()["extra"]["problems"])
    assert (row_of(first).on_hand, row_of(second).on_hand) == (10, 10)  # nothing was applied


def test_a_stale_row_in_the_middle_does_not_stop_the_rows_around_it(client: Client) -> None:
    vendor, first, _ = stocked(10)
    _, second = shop(stock=10, vendor_id=vendor)
    _, third = shop(stock=10, vendor_id=vendor)
    low, middle, high = sorted([first, second, third])
    rows = [
        {"variant_id": str(high), "on_hand": 7, "expected_version": 1},
        {"variant_id": str(middle), "on_hand": 7, "expected_version": 99},
        {"variant_id": str(low), "on_hand": 7, "expected_version": 1},
    ]
    results = bulk(client, as_vendor(vendor, rows=rows)).json()["results"]
    assert [(r["variant_id"], r["ok"]) for r in results] == [
        (str(high), True),
        (str(middle), False),
        (str(low), True),
    ]
    assert results[1]["code"] == "stale_version"
    assert (row_of(low).on_hand, row_of(middle).on_hand, row_of(high).on_hand) == (7, 10, 7)
