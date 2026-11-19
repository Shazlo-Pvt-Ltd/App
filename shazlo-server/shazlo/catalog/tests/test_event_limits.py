"""Events with values that pass a type check but cannot be stored are refused, never a 500.

The vendor-admin service retries an event that gets a 5xx until it gives up, so a payload that
makes Core crash is a poison pill. Everything the database or the JSON codec cannot take is
refused here with `invalid_event` and a list of what is wrong, and nothing is stored.
"""

import uuid
from typing import Any

import pytest
from django.db import DataError

from shazlo.catalog import events
from shazlo.catalog.events import event_receive
from shazlo.catalog.models import CatalogItem, InboxEvent, ProductTombstone, VendorState
from shazlo.catalog.tests.test_events import PRODUCT_ID, VENDOR_ID, envelope, published
from shazlo.core.exceptions import ApplicationError
from shazlo.core.storable import INT4_MAX

pytestmark = pytest.mark.django_db

OVER = INT4_MAX + 1  # one more than a PostgreSQL integer holds
NASTY = "a\u0000b"  # Postgres refuses NUL in text and in JSON


def refused(event: dict[str, Any], *, by_the_net: bool = False) -> list[str]:
    """Send an event that must be refused as invalid; return what it says is wrong.

    The refusal must come from the checks that name the field, not from the net under them (a
    DataError caught in event_receive): the net would also hide a bound that had been removed.
    """
    seen_before = InboxEvent.objects.count()
    with pytest.raises(ApplicationError) as error:
        event_receive(event)
    assert error.value.extra["code"] == "invalid_event"
    problems: list[str] = error.value.extra["problems"]
    assert problems
    assert any("cannot be stored" in problem for problem in problems) == by_the_net, problems
    # Refused whole: no inbox row, so a corrected resend under the same id is not a duplicate.
    assert InboxEvent.objects.count() == seen_before
    return problems


def nested(levels: int) -> Any:
    value: Any = "leaf"
    for _ in range(levels):
        value = [value]
    return value


def variant_row(**changes: Any) -> dict[str, Any]:
    return {
        "variant_id": str(uuid.uuid4()),
        "size": "M",
        "color": "Red",
        "price_paise": 100,
        "mrp_paise": 100,
        **changes,
    }


def image(url: str = "https://img.test/a.jpg", **changes: Any) -> dict[str, Any]:
    return {"url": url, "angle": "front", "position": 0, **changes}


# --- numbers past the column ----------------------------------------------------------------


@pytest.mark.parametrize(
    "changes",
    [
        {"version": OVER},
        {"min_price_paise": OVER, "max_price_paise": OVER},
        {"max_price_paise": OVER},
        {"return_window_days": 32768},
        {"commission_bps": 10001},
        {"variants": [variant_row(price_paise=OVER)]},
        {"variants": [variant_row(mrp_paise=OVER)]},
        {"images": [image(position=1001)]},
    ],
    ids=[
        "version",
        "both prices",
        "max price",
        "return window",
        "commission",
        "variant price",
        "variant mrp",
        "image position",
    ],
)
def test_a_number_the_database_cannot_hold_is_refused(changes: dict[str, Any]) -> None:
    refused(envelope(published(**changes)))
    assert not CatalogItem.objects.exists()


def test_the_largest_numbers_the_database_can_hold_are_accepted() -> None:
    top = published(
        version=INT4_MAX,
        min_price_paise=INT4_MAX,
        max_price_paise=INT4_MAX,
        return_window_days=32767,
        variants=[variant_row(price_paise=INT4_MAX, mrp_paise=INT4_MAX)],
    )
    assert event_receive(envelope(top)) == "accepted"
    assert CatalogItem.objects.get(pk=PRODUCT_ID).version == INT4_MAX


@pytest.mark.parametrize(
    ("event_type", "payload"),
    [
        ("product.unpublished", {"product_id": str(PRODUCT_ID), "reason": "archived"}),
        ("vendor.status_changed", {"vendor_id": str(VENDOR_ID), "status": "approved"}),
        (
            "vendor.commission_changed",
            {
                "vendor_id": str(VENDOR_ID),
                "commission_bps": 100,
                "effective_from": "2026-11-12T09:30:00+05:30",
            },
        ),
    ],
    ids=["unpublish", "vendor status", "vendor commission"],
)
def test_the_other_events_refuse_a_version_past_the_column_too(
    event_type: str, payload: dict[str, Any]
) -> None:
    refused(envelope(payload | {"version": OVER}, event_type))
    assert not VendorState.objects.exists()
    assert not ProductTombstone.objects.exists()


@pytest.mark.parametrize("when", ["0001-01-01T00:00:00+05:30", "9999-12-31T23:59:59-05:00"])
def test_a_time_that_could_not_be_read_back_is_refused(when: str) -> None:
    """Postgres stores these, but once the offset is applied they no longer fit a Python datetime,
    so every query that loaded the row would fail."""
    refused(
        envelope(
            {
                "vendor_id": str(VENDOR_ID),
                "commission_bps": 100,
                "effective_from": when,
                "version": 1,
            },
            "vendor.commission_changed",
        )
    )
    assert not VendorState.objects.exists()


@pytest.mark.parametrize("when", ["0001-01-01T00:00:00+05:30", "9999-12-31T23:59:59-05:00"])
def test_an_occurred_at_that_could_not_be_read_back_is_refused_too(when: str) -> None:
    """It is kept on the product (`source_updated_at`), so such a product could not be loaded."""
    refused(envelope(published()) | {"occurred_at": when})
    assert not CatalogItem.objects.exists()


# --- text the database refuses --------------------------------------------------------------


@pytest.mark.parametrize(
    "changes",
    [
        {"title": NASTY},
        {"description": NASTY},
        {"vendor_name": NASTY},
        {"category_slug": NASTY},
        {"category_name": NASTY},
        {"fabric": NASTY},
        {"attributes": {"fit": NASTY}},
        {"attributes": {NASTY: "fit"}},
        {"attributes": {"care": {"wash": ["cold", {"dry": NASTY}]}}},
        {"a_field_nobody_defined": NASTY},
        {NASTY: "a key nobody defined"},
        {"images": [image(angle=NASTY)]},
        {"images": [image(url=f"https://img.test/{NASTY}.jpg")]},
        {"variants": [variant_row(size=NASTY)]},
        {"variants": [variant_row(color=NASTY)]},
        {"title": "bad \ud800 surrogate"},
    ],
    ids=[
        "title",
        "description",
        "vendor name",
        "category slug",
        "category name",
        "fabric",
        "attribute value",
        "attribute key",
        "nested attribute",
        "unknown field value",
        "unknown field key",
        "image angle",
        "image url",
        "variant size",
        "variant colour",
        "lone surrogate",
    ],
)
def test_a_nul_or_a_lone_surrogate_anywhere_in_a_product_payload_is_refused(
    changes: dict[str, Any],
) -> None:
    refused(envelope(published(**changes)))
    assert not CatalogItem.objects.exists()


@pytest.mark.parametrize("event_type", ["product.unpublished", "vendor.status_changed"])
def test_the_same_rule_covers_every_event_type_because_the_whole_payload_is_stored(
    event_type: str,
) -> None:
    good: dict[str, Any] = (
        {"product_id": str(PRODUCT_ID), "reason": "archived", "version": 2}
        if event_type == "product.unpublished"
        else {"vendor_id": str(VENDOR_ID), "status": "approved", "version": 1}
    )
    refused(envelope(good | {"note": {"deep": [NASTY]}}, event_type))


def test_nan_and_infinity_are_refused_because_postgres_json_has_neither() -> None:
    refused(envelope(published(attributes={"weight": float("nan")})))
    refused(envelope(published(attributes={"weight": [float("inf")]})))


# --- shape and size -------------------------------------------------------------------------


def test_nesting_is_limited_and_the_limit_is_exact() -> None:
    # payload (1) > attributes (2) > the lists: eight levels in all is the most allowed
    assert event_receive(envelope(published(attributes={"a": nested(6)}))) == "accepted"
    refused(envelope(published(version=2, attributes={"a": nested(7)})))


@pytest.mark.parametrize("levels", [100, 1000, 20_000])
def test_a_very_deep_payload_is_refused_without_the_checker_running_out_of_stack(
    levels: int,
) -> None:
    refused(envelope(published(attributes={"a": nested(levels)})))


def test_images_are_limited_to_twenty() -> None:
    assert event_receive(envelope(published(images=[image()] * 20))) == "accepted"
    refused(envelope(published(version=2, images=[image()] * 21)))


def test_variants_are_limited_to_two_hundred() -> None:
    many = [variant_row() for _ in range(200)]
    assert event_receive(envelope(published(variants=many))) == "accepted"
    refused(envelope(published(version=2, variants=[*many, variant_row()])))


def test_attributes_are_limited_in_count() -> None:
    assert event_receive(envelope(published(attributes={f"k{i}": "v" for i in range(50)}))) == (
        "accepted"
    )
    refused(envelope(published(version=2, attributes={f"k{i}": "v" for i in range(51)})))


def test_attribute_names_are_limited_in_length() -> None:
    assert event_receive(envelope(published(attributes={"k" * 80: "v"}))) == "accepted"
    refused(envelope(published(version=2, attributes={"k" * 81: "v"})))


def test_attributes_are_limited_in_total_size() -> None:
    assert event_receive(envelope(published(attributes={"k" * 80: "x" * 8000}))) == "accepted"
    refused(envelope(published(version=2, attributes={"story": "x" * 9000})))


@pytest.mark.parametrize(
    "changes",
    [
        {"description": "x" * 5001},
        {"variants": [variant_row(size="x" * 41)]},
        {"variants": [variant_row(color="x" * 41)]},
        {"images": [image(angle="x" * 41)]},
    ],
    ids=["description", "size", "colour", "angle"],
)
def test_text_that_is_longer_than_where_it_ends_up_is_refused(changes: dict[str, Any]) -> None:
    refused(envelope(published(**changes)))


def test_the_longest_texts_are_accepted() -> None:
    longest = published(
        description="x" * 5000,
        variants=[variant_row(size="x" * 40, color="y" * 40)],
        images=[image(angle="z" * 40)],
    )
    assert event_receive(envelope(longest)) == "accepted"


def test_the_problems_in_an_answer_are_capped_so_an_error_is_not_larger_than_the_request() -> None:
    broken = [variant_row(price_paise=-1, mrp_paise=-1) for _ in range(100)]
    problems = refused(envelope(published(variants=broken)))
    assert len(problems) == 21
    assert problems[-1].startswith("... and ")
    assert all(len(problem) <= 200 for problem in problems)


# --- photos ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "url",
    [
        "file:///etc/passwd",
        "gopher://img.test/a",
        "data:image/png;base64,AAAA",
        "javascript:alert(1)",
        "ftp://img.test/a.jpg",
        "//img.test/a.jpg",
        "/a.jpg",
        "img.test/a.jpg",
        "http://",
        "https:///a.jpg",
        "https://user:secret@img.test/a.jpg",
        "https://user@img.test/a.jpg",
        "https://@img.test/a.jpg",
        "https://img.test:99999/a.jpg",
        "https://img.test/a b.jpg",
        "https://img.test/a\r\nX: y",
        " https://img.test/a.jpg",
    ],
)
def test_only_plain_http_and_https_photo_urls_without_credentials_are_accepted(url: str) -> None:
    """The URL is handed on to the embedding service, so it must be a web address and nothing
    else."""
    refused(envelope(published(images=[image(url)])))
    assert not CatalogItem.objects.exists()


@pytest.mark.parametrize(
    "url",
    [
        "https://img.test/a.jpg",
        "http://img.test/a.jpg",
        "HTTPS://IMG.TEST/a.jpg",
        "https://img.test:8443/a/b.jpg?size=large&v=2#top",
        "https://203.0.113.7/a.jpg",
        "https://img.test/a%20b.jpg",
    ],
)
def test_ordinary_photo_urls_are_accepted(url: str) -> None:
    assert event_receive(envelope(published(images=[image(url)]))) == "accepted"


# --- the net under the checks ---------------------------------------------------------------


@pytest.mark.parametrize("failure", [DataError("value too large"), OverflowError("too big")])
def test_a_value_the_checks_missed_is_a_refusal_with_everything_rolled_back_not_a_500(
    monkeypatch: pytest.MonkeyPatch, failure: Exception
) -> None:
    def breaks_after_writing(payload: dict[str, Any], occurred_at: Any, guard: Any) -> bool:
        CatalogItem.objects.create(
            pk=PRODUCT_ID,
            source="vendor",
            vendor_id=VENDOR_ID,
            title="half done",
            category_slug="x",
            category_name="x",
            gender="women",
            min_price_paise=1,
            max_price_paise=1,
        )
        raise failure

    monkeypatch.setitem(events._HANDLERS, "product.published", breaks_after_writing)
    problems = refused(envelope(published()), by_the_net=True)
    assert "cannot be stored" in problems[0]
    assert not CatalogItem.objects.exists()  # the half-written row went with the transaction
