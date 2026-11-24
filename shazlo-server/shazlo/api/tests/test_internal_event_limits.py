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
from django.conf import settings
from django.test import Client

from shazlo.api.tests.internal_support import post_published, published_headers
from shazlo.catalog.events import MAX_DESCRIPTION, MAX_IMAGES, MAX_VARIANTS
from shazlo.catalog.models import CatalogItem, InboxEvent, ProductTombstone, VendorState
from shazlo.catalog.tests.test_events import (
    OTHER_VENDOR,
    PRODUCT_ID,
    VENDOR_ID,
    WHEN,
    commission_changed,
    envelope,
    known_vendor,  # noqa: F401 - a fixture, used by pytestmark
    unpublished,
)
from shazlo.catalog.tests.test_events import published as product
from shazlo.core.storable import INT4_MAX

URL = "/internal/v1/events"
VENDOR = VENDOR_ID
PRODUCT = PRODUCT_ID
NASTY = "a\u0000b"

pytestmark = [
    pytest.mark.django_db,
    pytest.mark.usefixtures("internal_secret", "known_vendor"),
]


def status_changed(version: int = 1, **changes: Any) -> dict[str, Any]:
    payload = {"vendor_id": str(VENDOR), "status": "approved", "changed_at": WHEN} | changes
    return envelope(payload, "vendor.status_changed", version=version)


def send(body: Any) -> Any:
    """Signed over the exact bytes, as the vendor portal sends them. A 500 comes back as a status
    here instead of raising, so a regression reads as '500', not as a stack trace."""
    return post_published(Client(raise_request_exception=False), body)


def send_raw(body: bytes, event_id: str) -> Any:
    client = Client(raise_request_exception=False)
    headers = published_headers(body, event_id=event_id)
    return client.post(URL, data=body, content_type="application/json", **headers)


def spliced(event: dict[str, Any], field: str, raw_json: str) -> Any:
    """Send the event with one more payload field whose value is written by hand: json.dumps
    refuses to write NaN in strict mode, or a document nested deeper than it will follow."""
    head = json.dumps(event)
    assert head.endswith("}}")  # the payload is the envelope's last field
    return send_raw((head[:-2] + f', "{field}": {raw_json}' + "}}").encode(), event["event_id"])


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


def _unpublish_with_note() -> dict[str, Any]:
    event = unpublished(version=2)
    event["payload"]["note"] = NASTY
    return event


@pytest.mark.parametrize(
    "event",
    [
        envelope(product(title=NASTY)),
        envelope(product(description=NASTY)),
        envelope(product(extra={"k": NASTY})),
        envelope(product(extra={NASTY: "k"})),
        envelope(product(extra_field={"deep": [NASTY]})),
        _unpublish_with_note(),
        status_changed(note=NASTY),
    ],
    ids=[
        "title",
        "description",
        "unknown object value",
        "unknown object key",
        "unknown nested field",
        "unpublished",
        "vendor status",
    ],
)
def test_a_nul_anywhere_in_a_payload_is_refused(event: dict[str, Any]) -> None:
    assert_refused(send(event), code="validation_error")
    assert not CatalogItem.objects.exists()
    assert not VendorState.objects.exclude(pk=VENDOR).exists()


def test_a_lone_surrogate_in_a_payload_is_refused() -> None:
    event = envelope(product())
    body = json.dumps(event).replace("Block-print kurta", "bad " + chr(92) + "ud800 text")
    assert_refused(send_raw(body.encode(), event["event_id"]), code="validation_error")


def test_nan_is_refused_because_postgres_json_does_not_have_it() -> None:
    assert_refused(spliced(envelope(product()), "extra", '{"w": NaN}'), code="validation_error")


# --- numbers --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "changes",
    [
        {"version": INT4_MAX + 1},
        {"variants": [{**product()["variants"][0], "price_paise": INT4_MAX + 1}]},
        {"return_window_days": 32768},
    ],
    ids=["version", "price", "return window"],
)
def test_a_number_past_the_database_range_is_refused(changes: dict[str, Any]) -> None:
    # The envelope's version is checked at the door, the payload's numbers by event_receive.
    code = "validation_error" if "version" in changes else "invalid_event"
    assert_refused(send(envelope(product(**changes))), code=code)
    assert not CatalogItem.objects.exists()


@pytest.mark.parametrize(
    "event",
    [
        unpublished(version=INT4_MAX + 1),
        status_changed(version=INT4_MAX + 1),
        commission_changed(100, version=INT4_MAX + 1),
    ],
    ids=["unpublish", "vendor status", "vendor commission"],
)
def test_every_event_refuses_a_version_past_the_database_range(event: dict[str, Any]) -> None:
    assert_refused(send(event), code="validation_error")
    assert not ProductTombstone.objects.exists()
    assert not VendorState.objects.exclude(pk=VENDOR).exists()
    assert VendorState.objects.get(pk=VENDOR).status_version == 0


@pytest.mark.parametrize("when", ["0001-01-01T00:00:00+05:30", "9999-12-31T23:59:59-05:00"])
def test_an_occurred_at_that_could_not_be_read_back_is_refused(when: str) -> None:
    assert_refused(send(status_changed() | {"occurred_at": when}), code="validation_error")
    assert_refused(send(envelope(product()) | {"occurred_at": when}), code="validation_error")
    assert VendorState.objects.get(pk=VENDOR).status_version == 0
    assert not CatalogItem.objects.exists()


@pytest.mark.parametrize("when", ["0001-01-01T00:00:00+05:30", "9999-12-31T23:59:59-05:00"])
def test_an_effective_from_that_could_not_be_read_back_is_refused(when: str) -> None:
    event = commission_changed(100, version=1, vendor_id=OTHER_VENDOR)
    event["payload"]["effective_from"] = when
    assert_refused(send(event))
    assert not VendorState.objects.filter(pk=OTHER_VENDOR).exists()


# --- shape ----------------------------------------------------------------------------------


@pytest.mark.parametrize("levels", [9, 100, 5_000, 100_000])
def test_a_payload_nested_too_deep_is_refused_whatever_the_depth(levels: int) -> None:
    """From a few levels over the limit to deeper than any parser will follow. The splice is by
    hand because json.dumps itself refuses to write such a document."""
    nested = "[" * levels + "]" * levels
    assert_refused(
        spliced(envelope(product()), "extra", '{"a": ' + nested + "}"), code="validation_error"
    )


def test_the_deepest_allowed_payload_is_accepted() -> None:
    nested = "[" * 6 + '"x"' + "]" * 6  # payload > an unknown object > six lists: eight levels
    assert spliced(envelope(product()), "extra", '{"a": ' + nested + "}").status_code == 200


def _one_variant() -> dict[str, Any]:
    return {
        "variant_id": str(uuid.uuid4()),
        "sku": "KUR-001",
        "price_paise": 1,
        "mrp_paise": 1,
    }


@pytest.mark.parametrize(
    "changes",
    [
        {"images": [{"url": "https://img.test/a.jpg", "position": 1}] * (MAX_IMAGES + 1)},
        {"variants": [_one_variant() for _ in range(MAX_VARIANTS + 1)]},
        {"description": "x" * (MAX_DESCRIPTION + 1)},
    ],
    ids=["images", "variants", "description"],
)
def test_lists_and_texts_have_a_limit(changes: dict[str, Any]) -> None:
    assert_refused(send(envelope(product(**changes))))


@pytest.mark.parametrize(
    "url",
    [
        "file:///etc/passwd",
        "gopher://x/a",
        "data:image/png;base64,AAAA",
        "https://u:p@x.test/a",
        "http://img.test/a.jpg",
    ],
)
def test_a_photo_that_is_not_a_plain_https_address_never_reaches_the_embedding_service(
    url: str,
) -> None:
    assert_refused(send(envelope(product(images=[{"url": url, "position": 1}]))))
    assert not CatalogItem.objects.exists()


def test_the_list_of_problems_in_an_answer_is_capped() -> None:
    broken = [_one_variant() | {"price_paise": -1, "mrp_paise": -1} for _ in range(150)]
    response = send(envelope(product(variants=broken)))
    problems = response.json()["extra"]["problems"]
    assert response.status_code == 422
    assert len(problems) == 21
    assert problems[-1].startswith("... and ")
    assert len(response.content) < 4000


def test_a_body_over_the_contracts_size_limit_is_refused_with_413() -> None:
    event = envelope(product())
    limit = settings.VENDOR_PUBLISHING_MAX_BODY_BYTES
    event["payload"]["padding"] = ""
    padding = limit + 1 - len(json.dumps(event).encode())
    event["payload"]["padding"] = "x" * padding
    assert len(json.dumps(event).encode()) == limit + 1
    response = send(event)
    assert response.status_code == 413
    assert response.json()["extra"]["code"] == "payload_too_large"
    assert not InboxEvent.objects.exists()


def test_a_body_at_the_contracts_size_limit_is_accepted() -> None:
    event = envelope(product())
    event["payload"]["padding"] = ""
    padding = settings.VENDOR_PUBLISHING_MAX_BODY_BYTES - len(json.dumps(event).encode())
    event["payload"]["padding"] = "x" * padding
    assert send(event).status_code == 200


# --- ownership and order, through the door --------------------------------------------------


def test_a_publish_naming_another_vendor_for_an_existing_product_is_a_422() -> None:
    assert send(envelope(product())).status_code == 200
    response = send(envelope(product(vendor_id=str(OTHER_VENDOR), version=2)))
    assert_refused_but_first_event_kept(response)
    assert CatalogItem.objects.get(pk=PRODUCT).vendor_id == VENDOR


def assert_refused_but_first_event_kept(response: Any) -> None:
    assert response.status_code == 422
    assert response.json()["extra"]["code"] == "invalid_event"
    assert InboxEvent.objects.count() == 1  # the refused one left no row


def test_an_unpublish_before_the_publish_keeps_the_product_off_the_shop() -> None:
    assert send(unpublished(version=4)).json()["status"] == "accepted"
    late = send(envelope(product(version=3)))
    assert late.json()["status"] == "stale"
    assert not CatalogItem.objects.exists()
    assert send(envelope(product(version=5))).json()["status"] == "accepted"
    assert CatalogItem.objects.get(pk=PRODUCT).status == "approved"
