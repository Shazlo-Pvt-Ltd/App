"""POST /internal/v1/events with values that are signed and well formed but cannot be stored.

Each of these used to be a 500 after a valid signature, and an event that gets a 5xx is retried
until the sender marks it failed for good. They are all 4xx now, and nothing is stored.
(The same checks, one by one, are in shazlo/catalog/tests/test_event_limits.py; this file proves
they are in front of the door, including where a byte-level splice is needed.)
"""

import json
import uuid
from typing import Any

import pytest
from django.test import Client

from shazlo.api.tests.internal_support import post_signed, signed_headers
from shazlo.catalog.models import CatalogItem, InboxEvent, ProductTombstone, VendorState
from shazlo.core.storable import INT4_MAX

URL = "/internal/v1/events"
VENDOR = uuid.UUID("22222222-2222-2222-2222-222222222222")
OTHER_VENDOR = uuid.UUID("33333333-3333-3333-3333-333333333333")
PRODUCT = uuid.UUID("11111111-1111-1111-1111-111111111111")
NASTY = "a\u0000b"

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


def product(**changes: Any) -> dict[str, Any]:
    return {
        "product_id": str(PRODUCT),
        "vendor_id": str(VENDOR),
        "vendor_name": "Asha Textiles",
        "commission_bps": 1500,
        "title": "Cotton kurta",
        "category_slug": "kurtas",
        "category_name": "Kurtas",
        "gender": "women",
        "min_price_paise": 79900,
        "max_price_paise": 79900,
        "variants": [
            {
                "variant_id": str(uuid.uuid4()),
                "size": "M",
                "color": "Red",
                "price_paise": 79900,
                "mrp_paise": 79900,
            }
        ],
        "images": [{"url": "https://img.test/a.jpg", "position": 0}],
        "version": 1,
        **changes,
    }


def send(body: Any) -> Any:
    """Signed over the exact bytes, as the vendor-admin service sends them. A 500 comes back as a
    status here instead of raising, so a regression reads as '500', not as a stack trace."""
    return post_signed(Client(raise_request_exception=False), URL, body)


def send_raw(body: bytes) -> Any:
    client = Client(raise_request_exception=False)
    return client.post(URL, data=body, content_type="application/json", **signed_headers(body))


def assert_refused(response: Any, *, code: str = "invalid_event") -> None:
    assert response.status_code == 422, (response.status_code, response.content[:200])
    extra = response.json()["extra"]
    # validation_error: refused at the door (the envelope, or the walk over the payload);
    # invalid_event: refused by event_receive, which owns what an event may say.
    assert extra["code"] == code, extra
    # Refused by a check that names the field, not by the net under the checks (a DataError).
    assert not any("cannot be stored" in problem for problem in extra.get("problems", []))
    assert not InboxEvent.objects.exists()


# --- NUL and the like -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("event_type", "payload"),
    [
        ("product.published", product(title=NASTY)),
        ("product.published", product(description=NASTY)),
        ("product.published", product(attributes={"k": NASTY})),
        ("product.published", product(attributes={NASTY: "k"})),
        ("product.published", product(extra_field={"deep": [NASTY]})),
        ("product.updated", product(title=NASTY)),
        (
            "product.unpublished",
            {"product_id": str(PRODUCT), "reason": "archived", "version": 2, "note": NASTY},
        ),
        (
            "vendor.status_changed",
            {"vendor_id": str(VENDOR), "status": "approved", "version": 1, "note": NASTY},
        ),
    ],
    ids=[
        "title",
        "description",
        "attribute value",
        "attribute key",
        "unknown nested field",
        "updated",
        "unpublished",
        "vendor status",
    ],
)
def test_a_nul_anywhere_in_a_payload_is_refused(event_type: str, payload: dict[str, Any]) -> None:
    assert_refused(send(envelope(event_type, payload)), code="validation_error")
    assert not CatalogItem.objects.exists()
    assert not VendorState.objects.exists()


def test_a_lone_surrogate_in_a_payload_is_refused() -> None:
    body = json.dumps(envelope("product.published", product())).replace(
        "Cotton kurta", "bad " + chr(92) + "ud800 text"
    )
    assert_refused(send_raw(body.encode()), code="validation_error")


def test_nan_is_refused_because_postgres_json_does_not_have_it() -> None:
    head = json.dumps(envelope("product.published", product()))
    assert_refused(
        send_raw((head[:-2] + ', "attributes": {"w": NaN}}}').encode()), code="validation_error"
    )


# --- numbers --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "changes",
    [
        {"version": INT4_MAX + 1},
        {"min_price_paise": INT4_MAX + 1, "max_price_paise": INT4_MAX + 1},
        {"return_window_days": 32768},
    ],
    ids=["version", "price", "return window"],
)
def test_a_number_past_the_database_range_is_refused(changes: dict[str, Any]) -> None:
    assert_refused(send(envelope("product.published", product(**changes))))
    assert not CatalogItem.objects.exists()


@pytest.mark.parametrize(
    ("event_type", "payload"),
    [
        ("product.unpublished", {"product_id": str(PRODUCT), "reason": "archived"}),
        ("vendor.status_changed", {"vendor_id": str(VENDOR), "status": "approved"}),
        (
            "vendor.commission_changed",
            {
                "vendor_id": str(VENDOR),
                "commission_bps": 100,
                "effective_from": "2026-11-12T09:30:00+05:30",
            },
        ),
    ],
)
def test_every_event_refuses_a_version_past_the_database_range(
    event_type: str, payload: dict[str, Any]
) -> None:
    assert_refused(send(envelope(event_type, payload | {"version": INT4_MAX + 1})))
    assert not ProductTombstone.objects.exists()
    assert not VendorState.objects.exists()


@pytest.mark.parametrize("when", ["0001-01-01T00:00:00+05:30", "9999-12-31T23:59:59-05:00"])
def test_an_occurred_at_that_could_not_be_read_back_is_refused(when: str) -> None:
    status = {"vendor_id": str(VENDOR), "status": "approved", "version": 1}
    assert_refused(
        send(envelope("vendor.status_changed", status, occurred_at=when)), code="validation_error"
    )
    product_event = envelope("product.published", product(), occurred_at=when)
    assert_refused(send(product_event), code="validation_error")
    assert not VendorState.objects.exists()
    assert not CatalogItem.objects.exists()


@pytest.mark.parametrize("when", ["0001-01-01T00:00:00+05:30", "9999-12-31T23:59:59-05:00"])
def test_an_effective_from_that_could_not_be_read_back_is_refused(when: str) -> None:
    commission = {
        "vendor_id": str(VENDOR),
        "commission_bps": 100,
        "effective_from": when,
        "version": 1,
    }
    assert_refused(send(envelope("vendor.commission_changed", commission)))
    assert not VendorState.objects.exists()


# --- shape ----------------------------------------------------------------------------------


@pytest.mark.parametrize("levels", [9, 100, 5_000, 100_000])
def test_a_payload_nested_too_deep_is_refused_whatever_the_depth(levels: int) -> None:
    """From a few levels over the limit to deeper than any parser will follow. The splice is by
    hand because json.dumps itself refuses to write such a document."""
    head = json.dumps(envelope("product.published", product()))
    nested = "[" * levels + "]" * levels
    assert_refused(
        send_raw((head[:-2] + ', "attributes": {"a": ' + nested + "}}}").encode()),
        code="validation_error",
    )


def test_the_deepest_allowed_payload_is_accepted() -> None:
    head = json.dumps(envelope("product.published", product()))
    nested = "[" * 6 + '"x"' + "]" * 6  # payload > attributes > six lists: eight levels
    body = (head[:-2] + ', "attributes": {"a": ' + nested + "}}}").encode()
    assert send_raw(body).status_code == 200


@pytest.mark.parametrize(
    "changes",
    [
        {"images": [{"url": "https://img.test/a.jpg"}] * 21},
        {"variants": [{"variant_id": str(uuid.uuid4()), "price_paise": 1, "mrp_paise": 1}] * 201},
        {"attributes": {f"k{i}": "v" for i in range(51)}},
        {"description": "x" * 5001},
    ],
    ids=["images", "variants", "attributes", "description"],
)
def test_lists_and_texts_without_a_limit_have_one(changes: dict[str, Any]) -> None:
    assert_refused(send(envelope("product.published", product(**changes))))


@pytest.mark.parametrize(
    "url",
    ["file:///etc/passwd", "gopher://x/a", "data:image/png;base64,AAAA", "https://u:p@x.test/a"],
)
def test_a_photo_that_is_not_a_plain_web_address_never_reaches_the_embedding_service(
    url: str,
) -> None:
    assert_refused(send(envelope("product.published", product(images=[{"url": url}]))))
    assert not CatalogItem.objects.exists()


def test_the_list_of_problems_in_an_answer_is_capped() -> None:
    broken = [{"variant_id": str(uuid.uuid4()), "price_paise": -1, "mrp_paise": -1}] * 150
    response = send(envelope("product.published", product(variants=broken)))
    problems = response.json()["extra"]["problems"]
    assert response.status_code == 422
    assert len(problems) == 21
    assert problems[-1].startswith("... and ")
    assert len(response.content) < 4000


# --- ownership and order, through the door --------------------------------------------------


def test_a_publish_naming_another_vendor_for_an_existing_product_is_a_422() -> None:
    assert send(envelope("product.published", product())).status_code == 200
    response = send(envelope("product.published", product(vendor_id=str(OTHER_VENDOR), version=2)))
    assert_refused_but_first_event_kept(response)
    assert CatalogItem.objects.get(pk=PRODUCT).vendor_id == VENDOR


def assert_refused_but_first_event_kept(response: Any) -> None:
    assert response.status_code == 422
    assert response.json()["extra"]["code"] == "invalid_event"
    assert InboxEvent.objects.count() == 1  # the refused one left no row


def test_an_unpublish_before_the_publish_keeps_the_product_off_the_shop() -> None:
    gone = {"product_id": str(PRODUCT), "reason": "archived", "version": 4}
    assert send(envelope("product.unpublished", gone)).json() == {"status": "accepted"}
    late = send(envelope("product.published", product(version=3)))
    assert late.json() == {"status": "stale"}
    assert not CatalogItem.objects.exists()
    assert send(envelope("product.published", product(version=5))).json() == {"status": "accepted"}
    assert CatalogItem.objects.get(pk=PRODUCT).status == "approved"
