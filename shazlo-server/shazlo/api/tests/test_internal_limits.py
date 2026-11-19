"""Command bodies whose values pass a type check but cannot be stored, or are absurdly large.

A signed call is trusted to come from the vendor-admin service, not to be correct. A NUL in a
reason, an amount past the database's integer, a bulk call full of mistakes: each used to be a 500
(or an answer far larger than the request) after a valid signature. They are all 422 now.
"""

import json
import uuid
from typing import Any

import pytest
from django.test import Client

from shazlo.api.tests.internal_support import ADMIN, VENDOR_USER, command, signed_headers
from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.core.storable import INT4_MAX
from shazlo.orders.inventory import MAX_ON_HAND
from shazlo.orders.tests.support import make_serviceable, place_order

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]

NASTY = "a\u0000b"  # Postgres refuses NUL in text
ORDER = uuid.UUID("99999999-9999-4999-8999-999999999999")  # nobody's order: a 404 if it gets in
RETURN = uuid.UUID("88888888-8888-4888-8888-888888888888")
VARIANT = uuid.UUID("77777777-7777-4777-8777-777777777777")
VENDOR = uuid.UUID("66666666-6666-4666-8666-666666666666")


@pytest.fixture(autouse=True)
def serviceable() -> None:
    make_serviceable()


def call(method: str, path: str, body: Any, *, actor: str = ADMIN) -> Any:
    """A signed command with a key, so one that needs a key is not refused for that reason."""
    client = Client(raise_request_exception=False)
    return command(client, method, path, body, actor=actor, key="k-" + uuid.uuid4().hex)


def code_of(response: Any) -> str:
    return str(response.json()["extra"]["code"])


# Every string a command takes, each in a body that is otherwise valid. {text} is the field under
# test: a clean value must get past validation (404: nobody's order), the nasty ones must not.
STRING_FIELDS = [
    ("POST", f"/internal/v1/orders/{ORDER}/ship", {"courier_name": "{text}"}),
    ("POST", f"/internal/v1/orders/{ORDER}/ship", {"tracking_ref": "{text}"}),
    ("POST", f"/internal/v1/orders/{ORDER}/cancel", {"reason": "{text}"}),
    ("POST", f"/internal/v1/orders/{ORDER}/deliver", {"note": "{text}"}),
    ("POST", f"/internal/v1/orders/{ORDER}/delivery", {"courier_name": "{text}"}),
    ("POST", f"/internal/v1/orders/{ORDER}/delivery", {"tracking_ref": "{text}"}),
    (
        "POST",
        f"/internal/v1/orders/{ORDER}/payment-collected",
        {"amount_paise": 1, "reference": "{text}"},
    ),
    ("POST", f"/internal/v1/orders/{ORDER}/refund", {"amount_paise": 1, "reason": "{text}"}),
    (
        "POST",
        f"/internal/v1/returns/{RETURN}/decision",
        {"decision": "decline", "reason": "{text}"},
    ),
]
STRING_FIELD_IDS = [
    "ship courier",
    "ship tracking",
    "cancel reason",
    "deliver note",
    "delivery courier",
    "delivery tracking",
    "payment reference",
    "refund reason",
    "decline reason",
]


def with_text(body: dict[str, Any], text: str) -> dict[str, Any]:
    return {key: (text if value == "{text}" else value) for key, value in body.items()}


@pytest.mark.parametrize(("method", "path", "body"), STRING_FIELDS, ids=STRING_FIELD_IDS)
def test_text_in_a_command_that_the_database_cannot_hold_is_a_422_not_a_500(
    method: str, path: str, body: dict[str, Any]
) -> None:
    assert call(method, path, with_text(body, "fine")).status_code == 404  # the control
    for nasty in (NASTY, "bad \ud800 surrogate"):
        response = call(method, path, with_text(body, nasty))
        assert (response.status_code, code_of(response)) == (422, "validation_error"), nasty


def test_a_nul_in_a_text_nobody_reads_is_not_stored_so_it_cannot_hurt() -> None:
    """Unknown fields are dropped by the schema, never stored: nothing to refuse."""
    response = call("POST", f"/internal/v1/orders/{ORDER}/confirm", {"unknown": NASTY})
    assert response.status_code == 404


def test_a_nul_in_a_real_order_changes_nothing() -> None:
    order, _ = place_order()
    response = call("POST", f"/internal/v1/orders/{order.pk}/cancel", {"reason": NASTY})
    assert response.status_code == 422
    order.refresh_from_db()
    assert order.status == "placed"


def test_a_lone_surrogate_escape_in_the_raw_body_is_a_422() -> None:
    """json.loads accepts it; the database driver cannot encode it."""
    body = b'{"reason": "bad ' + bytes([92]) + b'ud800 text"}'
    client = Client(raise_request_exception=False)
    response = client.post(
        f"/internal/v1/orders/{ORDER}/cancel",
        data=body,
        content_type="application/json",
        **{**signed_headers(body), "HTTP_X_ACTOR": ADMIN},
    )
    assert response.status_code == 422


# --- numbers --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("path", "field"),
    [
        (f"/internal/v1/orders/{ORDER}/payment-collected", "amount_paise"),
        (f"/internal/v1/orders/{ORDER}/refund", "amount_paise"),
    ],
)
def test_an_amount_past_the_database_integer_is_refused_and_the_largest_is_not(
    path: str, field: str
) -> None:
    body = {field: INT4_MAX + 1, "reason": "r", "reference": "r"}
    response = call("POST", path, body)
    assert (response.status_code, code_of(response)) == (422, "validation_error")
    body[field] = INT4_MAX
    assert call("POST", path, body).status_code == 404  # past validation: nobody's order


def test_a_stock_count_past_the_stock_limit_is_refused_in_the_schema() -> None:
    path = f"/internal/v1/inventory/{VARIANT}"
    body = {"vendor_id": str(VENDOR), "expected_version": 0}
    over = call("PUT", path, body | {"on_hand": MAX_ON_HAND + 1}, actor=VENDOR_USER)
    assert (over.status_code, code_of(over)) == (422, "validation_error")
    at_limit = call("PUT", path, body | {"on_hand": MAX_ON_HAND}, actor=VENDOR_USER)
    assert at_limit.status_code == 404  # past validation: no such variant


def test_a_bulk_row_past_the_stock_limit_refuses_the_whole_call() -> None:
    rows = [{"variant_id": str(VARIANT), "on_hand": MAX_ON_HAND + 1, "expected_version": 0}]
    response = call(
        "POST",
        "/internal/v1/inventory/bulk",
        {"vendor_id": str(VENDOR), "rows": rows},
        actor=VENDOR_USER,
    )
    assert (response.status_code, code_of(response)) == (422, "validation_error")


@pytest.mark.parametrize("version", [INT4_MAX + 1, 2**63, 2**200])
def test_an_expected_version_past_the_database_integer_is_refused(version: int) -> None:
    single = call(
        "PUT",
        f"/internal/v1/inventory/{VARIANT}",
        {"vendor_id": str(VENDOR), "on_hand": 1, "expected_version": version},
        actor=VENDOR_USER,
    )
    assert (single.status_code, code_of(single)) == (422, "validation_error")
    rows = [{"variant_id": str(VARIANT), "on_hand": 1, "expected_version": version}]
    bulk = call(
        "POST",
        "/internal/v1/inventory/bulk",
        {"vendor_id": str(VENDOR), "rows": rows},
        actor=VENDOR_USER,
    )
    assert (bulk.status_code, code_of(bulk)) == (422, "validation_error")


def test_the_largest_expected_version_is_a_stale_version_not_an_error() -> None:
    product = VendorCatalogItemFactory.create(variants=[variant()])
    variant_id = uuid.UUID(product.variants[0]["id"])
    response = call(
        "PUT",
        f"/internal/v1/inventory/{variant_id}",
        {"vendor_id": str(product.vendor_id), "on_hand": 1, "expected_version": INT4_MAX},
        actor=VENDOR_USER,
    )
    assert (response.status_code, code_of(response)) == (409, "stale_version")


# --- the size of an answer ------------------------------------------------------------------


def test_an_answer_listing_what_is_wrong_is_never_larger_than_the_request() -> None:
    rows = [{"variant_id": "not a uuid", "on_hand": -1, "expected_version": "x"}] * 500
    body = {"vendor_id": str(VENDOR), "rows": rows}
    response = call("POST", "/internal/v1/inventory/bulk", body, actor=VENDOR_USER)
    problems = response.json()["extra"]["problems"]
    assert response.status_code == 422
    assert len(problems) == 21
    assert problems[-1].startswith("... and ")
    assert len(response.content) < len(json.dumps(body)) // 10
