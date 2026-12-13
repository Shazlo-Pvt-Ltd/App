"""Events from the vendor portal (its publishing contract, in contracts/): products, brand
profiles and vendors.

The helpers here build events in the contract's shape and are shared by the other event tests.
`known_vendor` gives the test vendor what a live vendor has before its products sell: a published
brand profile and a commission rate. Tests about what happens without them use another vendor.
"""

import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from typing import Any

import pytest

from shazlo.catalog.events import event_receive
from shazlo.catalog.models import (
    BrandProfile,
    CatalogItem,
    InboxEvent,
    ProductEmbedding,
    VendorState,
)
from shazlo.catalog.selectors import is_buyable, product_get
from shazlo.core.exceptions import ApplicationError

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("known_vendor")]

Capture = Callable[..., AbstractContextManager[list[Callable[[], None]]]]

PRODUCT_ID = uuid.UUID("11111111-1111-1111-1111-111111111111")
VENDOR_ID = uuid.UUID("22222222-2222-2222-2222-222222222222")
OTHER_VENDOR = uuid.UUID("33333333-3333-3333-3333-333333333333")
BRAND = "Asha Textiles"
COMMISSION_BPS = 1500
WHEN = "2026-10-28T10:00:00Z"

# Each event type's aggregate and the payload field that names it, as the contract has them.
_AGGREGATE_OF = {
    "product.published": ("product", "product_id"),
    "product.unpublished": ("product", "product_id"),
    "vendor.status_changed": ("vendor", "vendor_id"),
    "vendor.commission_changed": ("vendor", "vendor_id"),
    "brand_profile.published": ("brand_profile", "vendor_id"),
    "brand_profile.unpublished": ("brand_profile", "vendor_id"),
}


@pytest.fixture
def known_vendor() -> None:
    """The test vendor as it is once live: its brand profile published, its rate agreed."""
    BrandProfile.objects.create(
        vendor_id=VENDOR_ID,
        published=True,
        slug="asha-textiles",
        brand_name=BRAND,
        categories=["Kurtas"],
    )
    VendorState.objects.update_or_create(
        vendor_id=VENDOR_ID, defaults={"commission_bps": COMMISSION_BPS}
    )


def a_variant(
    number: int, size: str = "M", price_paise: int = 129900, **changes: Any
) -> dict[str, Any]:
    return {
        "variant_id": str(uuid.UUID(int=number)),
        "sku": f"KUR-{number:03d}",
        "size": size,
        "color": "Indigo",
        "price_paise": price_paise,
        "mrp_paise": 159900,
    } | changes


def published(**changes: Any) -> dict[str, Any]:
    """A product.published payload. A `version` given here goes to the envelope (see envelope)."""
    payload: dict[str, Any] = {
        "product_id": str(PRODUCT_ID),
        "vendor_id": str(VENDOR_ID),
        "sku": "KUR-001",
        "title": "Block-print kurta",
        "description": "Hand block printed.",
        "category": "Kurtas",
        "subcategory": "Straight",
        "gender": "women",
        "fabric": "Cotton",
        "variants": [a_variant(1, "M", 129900), a_variant(3, "L", 149900)],
        "images": [
            {"url": "https://img.test/back.jpg", "position": 2, "alt": "back"},
            {"url": "https://img.test/front.jpg", "position": 1, "alt": "front"},
        ],
        "weight_grams": 350,
        "returnable": True,
        "return_window_days": 7,
        "published_at": WHEN,
    }
    return payload | changes


def envelope(
    payload: dict[str, Any],
    type: str = "product.published",  # noqa: A002
    event_id: uuid.UUID | None = None,
    version: int | None = None,
) -> dict[str, Any]:
    """Wrap a payload the way the vendor portal sends it. The aggregate's version is `version`,
    else a `version` left in the payload by older helpers' callers, else 1."""
    payload = dict(payload)
    carried = payload.pop("version", None)
    kind, id_field = _AGGREGATE_OF.get(type, ("product", "product_id"))
    return {
        "event_id": str(event_id or uuid.uuid4()),
        "type": type,
        "version": version if version is not None else (carried if carried is not None else 1),
        "occurred_at": WHEN,
        "producer": "vendor-api",
        "aggregate": {"type": kind, "id": payload.get(id_field)},
        "payload": payload,
    }


def unpublished(
    version: int, reason: str = "archived", product_id: uuid.UUID = PRODUCT_ID
) -> dict[str, Any]:
    payload = {
        "product_id": str(product_id),
        "vendor_id": str(VENDOR_ID),
        "reason": reason,
        "unpublished_at": WHEN,
    }
    return envelope(payload, "product.unpublished", version=version)


def brand_published(
    version: int = 1, vendor_id: uuid.UUID = VENDOR_ID, **changes: Any
) -> dict[str, Any]:
    payload = {
        "vendor_id": str(vendor_id),
        "slug": "asha-textiles",
        "brand_name": BRAND,
        "tagline": "Hand block prints from Ahmedabad",
        "logo_url": "https://img.test/logo.png",
        "categories": ["Kurtas", "Sarees"],
        "price_range": {"min_paise": 99900, "max_paise": 499900},
        "published_at": WHEN,
    } | changes
    return envelope(payload, "brand_profile.published", version=version)


def brand_unpublished(version: int, vendor_id: uuid.UUID = VENDOR_ID) -> dict[str, Any]:
    payload = {"vendor_id": str(vendor_id), "reason": "withdrawn", "unpublished_at": WHEN}
    return envelope(payload, "brand_profile.unpublished", version=version)


def commission_changed(bps: int, version: int, vendor_id: uuid.UUID = VENDOR_ID) -> dict[str, Any]:
    payload = {"vendor_id": str(vendor_id), "commission_bps": bps, "effective_from": WHEN}
    return envelope(payload, "vendor.commission_changed", version=version)


def item(product_id: uuid.UUID = PRODUCT_ID) -> CatalogItem:
    return CatalogItem.objects.get(pk=product_id)


def publish_and_embed(capture: Capture, **changes: Any) -> None:
    with capture(execute=True):
        assert event_receive(envelope(published(**changes))) == "accepted"


# --- a published product ----------------------------------------------------------------


def test_a_published_product_is_stored_as_a_vendor_item(
    django_capture_on_commit_callbacks: Capture,
) -> None:
    with django_capture_on_commit_callbacks(execute=False):
        assert event_receive(envelope(published())) == "accepted"
    stored = item()
    assert (stored.source, stored.status, stored.version) == ("vendor", "approved", 1)
    assert (stored.vendor_id, stored.vendor_name, stored.commission_bps) == (
        VENDOR_ID,
        BRAND,
        COMMISSION_BPS,
    )
    assert (stored.title, stored.gender, stored.fabric) == ("Block-print kurta", "women", "Cotton")
    assert (stored.category_slug, stored.category_name) == ("kurtas", "Kurtas")
    assert (stored.min_price_paise, stored.max_price_paise) == (129900, 149900)  # from variants
    assert stored.attributes == {"subcategory": "Straight", "sku": "KUR-001", "weight_grams": 350}
    assert stored.source_updated_at is not None
    assert [i["alt"] for i in stored.images] == ["front", "back"]  # by position
    assert [v["sku"] for v in stored.variants] == ["KUR-001", "KUR-003"]


def test_it_reaches_the_feed_only_once_its_embedding_exists(
    django_capture_on_commit_callbacks: Capture,
) -> None:
    with django_capture_on_commit_callbacks(execute=False) as callbacks:
        event_receive(envelope(published()))
    assert item().feed_eligible is False
    assert len(callbacks) == 1  # the embedding job, scheduled for after the commit
    callbacks[0]()  # run it (Celery runs eagerly in tests)
    assert item().feed_eligible is True
    assert ProductEmbedding.objects.get(product_id=PRODUCT_ID).source_image_url == (
        "https://img.test/front.jpg"
    )


def test_a_variant_left_out_of_a_republish_is_dropped() -> None:
    event_receive(envelope(published()))
    event_receive(envelope(published(variants=[a_variant(1)], version=2)))
    assert [v["id"] for v in item().variants] == [str(uuid.UUID(int=1))]


def test_a_category_in_any_case_becomes_the_same_slug() -> None:
    event_receive(envelope(published(category="Party  WEAR")))
    assert (item().category_slug, item().category_name) == ("party-wear", "Party  WEAR")


# --- the brand profile ------------------------------------------------------------------------


def test_a_brand_profile_is_stored_with_everything_the_stores_screen_shows() -> None:
    assert event_receive(brand_published(vendor_id=OTHER_VENDOR, city="Ahmedabad")) == "accepted"
    profile = BrandProfile.objects.get(pk=OTHER_VENDOR)
    assert (profile.published, profile.brand_name, profile.slug) == (True, BRAND, "asha-textiles")
    assert (profile.logo_url, profile.categories) == (
        "https://img.test/logo.png",
        ["Kurtas", "Sarees"],
    )
    assert (profile.price_min_paise, profile.price_max_paise, profile.city) == (
        99900,
        499900,
        "Ahmedabad",
    )


def test_a_product_waits_unseen_until_its_brand_profile_arrives() -> None:
    other = uuid.uuid4()
    event_receive(envelope(published(product_id=str(other), vendor_id=str(OTHER_VENDOR))))
    assert (item(other).status, item(other).vendor_name) == ("awaiting_profile", "")
    assert product_get(other) is None

    assert event_receive(brand_published(vendor_id=OTHER_VENDOR)) == "accepted"
    assert (item(other).status, item(other).vendor_name) == ("approved", BRAND)
    assert product_get(other) is not None


def test_a_waiting_product_that_is_already_embedded_enters_the_feed_with_its_profile(
    django_capture_on_commit_callbacks: Capture,
) -> None:
    other = uuid.uuid4()
    with django_capture_on_commit_callbacks(execute=True):
        event_receive(envelope(published(product_id=str(other), vendor_id=str(OTHER_VENDOR))))
    assert ProductEmbedding.objects.filter(product_id=other).exists()  # embedded while waiting
    assert item(other).feed_eligible is False
    event_receive(brand_published(vendor_id=OTHER_VENDOR))
    assert item(other).feed_eligible is True


def test_unpublishing_the_profile_hides_the_brands_products_until_it_returns() -> None:
    event_receive(envelope(published()))
    assert event_receive(brand_unpublished(version=2)) == "accepted"
    assert (item().status, item().feed_eligible) == ("awaiting_profile", False)
    assert event_receive(brand_published(version=3)) == "accepted"
    assert item().status == "approved"


def test_a_new_brand_name_reaches_every_product_of_the_vendor() -> None:
    event_receive(envelope(published()))
    event_receive(brand_published(version=2, brand_name="Asha Studio"))
    assert item().vendor_name == "Asha Studio"


def test_an_old_brand_profile_is_stale() -> None:
    event_receive(brand_published(version=5, brand_name="Newest"))
    assert event_receive(brand_published(version=4, brand_name="Older")) == "stale"
    assert BrandProfile.objects.get(pk=VENDOR_ID).brand_name == "Newest"


def test_an_unpublish_before_any_publish_keeps_an_older_publish_out() -> None:
    assert event_receive(brand_unpublished(version=3, vendor_id=OTHER_VENDOR)) == "accepted"
    assert event_receive(brand_published(version=2, vendor_id=OTHER_VENDOR)) == "stale"
    assert BrandProfile.objects.get(pk=OTHER_VENDOR).published is False


def test_a_product_unpublished_by_the_vendor_stays_hidden_when_its_profile_returns() -> None:
    event_receive(envelope(published()))
    event_receive(unpublished(version=2))
    event_receive(brand_unpublished(version=2))
    event_receive(brand_published(version=3))
    assert item().status == "hidden"


# --- commission -------------------------------------------------------------------------------


def test_a_product_of_a_vendor_whose_rate_is_unknown_is_shown_but_not_buyable() -> None:
    other = uuid.uuid4()
    event_receive(brand_published(vendor_id=OTHER_VENDOR))
    event_receive(envelope(published(product_id=str(other), vendor_id=str(OTHER_VENDOR))))
    assert item(other).commission_bps is None
    assert item(other).status == "approved"
    assert is_buyable(item(other)) is False

    assert event_receive(commission_changed(1200, version=1, vendor_id=OTHER_VENDOR)) == "accepted"
    assert item(other).commission_bps == 1200
    assert is_buyable(item(other)) is True


# --- repeats and old events ---------------------------------------------------------------


def test_the_same_event_twice_changes_nothing_the_second_time() -> None:
    event = envelope(published())
    assert event_receive(event) == "accepted"
    assert event_receive(event) == "duplicate"
    assert InboxEvent.objects.count() == 1


def test_a_different_event_reusing_an_event_id_is_refused_and_changes_nothing() -> None:
    event_id = uuid.uuid4()
    assert event_receive(envelope(published(), event_id=event_id)) == "accepted"
    for reused in (
        envelope(published(title="Changed"), event_id=event_id),
        envelope(published(), event_id=event_id, version=2),
    ):
        with pytest.raises(ApplicationError) as error:
            event_receive(reused)
        assert error.value.extra == {"code": "idempotency_conflict", "eventId": str(event_id)}
    assert (item().title, item().version) == ("Block-print kurta", 1)


def test_an_event_that_is_not_newer_is_stale_and_changes_nothing() -> None:
    event_receive(envelope(published(), version=3))
    for older in (3, 2):
        assert event_receive(envelope(published(title="Old"), version=older)) == "stale"
    assert (item().title, item().version) == ("Block-print kurta", 3)
    assert InboxEvent.objects.filter(outcome="stale").count() == 2


def test_a_newer_publish_replaces_the_details(django_capture_on_commit_callbacks: Capture) -> None:
    publish_and_embed(django_capture_on_commit_callbacks)
    cheaper = [a_variant(1, "M", 99900), a_variant(3, "L", 149900)]
    with django_capture_on_commit_callbacks(execute=False) as callbacks:
        status = event_receive(
            envelope(published(title="Better kurta", variants=cheaper), version=2)
        )
    assert status == "accepted"
    assert (item().title, item().min_price_paise, item().version) == ("Better kurta", 99900, 2)
    # same photo: no new embedding, and the product never left the feed
    assert callbacks == []
    assert item().feed_eligible is True


def test_a_changed_main_photo_is_embedded_again_without_leaving_the_feed(
    django_capture_on_commit_callbacks: Capture,
) -> None:
    publish_and_embed(django_capture_on_commit_callbacks)
    new_images = [{"url": "https://img.test/new.jpg", "position": 1}]
    with django_capture_on_commit_callbacks(execute=False) as callbacks:
        event_receive(envelope(published(images=new_images), version=2))
    assert item().feed_eligible is True  # the old embedding serves until the new one lands
    assert len(callbacks) == 1
    callbacks[0]()
    assert ProductEmbedding.objects.get(product_id=PRODUCT_ID).source_image_url == (
        "https://img.test/new.jpg"
    )


# --- unpublishing -------------------------------------------------------------------------


def test_unpublishing_hides_the_product_and_takes_it_out_of_the_feed(
    django_capture_on_commit_callbacks: Capture,
) -> None:
    publish_and_embed(django_capture_on_commit_callbacks)
    assert event_receive(unpublished(version=2)) == "accepted"
    assert (item().status, item().feed_eligible, item().version) == ("hidden", False, 2)


def test_an_old_unpublish_does_not_hide_a_newer_product(
    django_capture_on_commit_callbacks: Capture,
) -> None:
    publish_and_embed(django_capture_on_commit_callbacks, version=5)
    assert event_receive(unpublished(version=4)) == "stale"
    assert (item().status, item().feed_eligible) == ("approved", True)


def test_unpublishing_a_product_we_never_saw_is_harmless() -> None:
    assert event_receive(unpublished(version=2)) == "accepted"
    assert CatalogItem.objects.count() == 0


def test_republishing_brings_it_straight_back_without_a_new_embedding(
    django_capture_on_commit_callbacks: Capture,
) -> None:
    publish_and_embed(django_capture_on_commit_callbacks)
    event_receive(unpublished(version=2))
    with django_capture_on_commit_callbacks(execute=False) as callbacks:
        event_receive(envelope(published(), version=3))
    assert (item().status, item().feed_eligible) == ("approved", True)
    assert callbacks == []


# --- bad input ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "changes",
    [
        {"gender": "robots"},
        {"title": ""},
        {"product_id": "not-a-uuid"},
        {"variants": []},  # at least one
        {"images": []},  # at least one
        {"variants": [a_variant(1, price_paise=0)]},  # at least 1 paisa
        {"variants": [a_variant(1, price_paise=200000)]},  # MRP below the price
        {"images": [{"url": "http://img.test/a.jpg", "position": 1}]},  # https only
        {"images": [{"url": "https://img.test/a.jpg", "position": 0}]},  # positions from 1
        {"returnable": True, "return_window_days": None},
        {"return_window_days": 31},
    ],
)
def test_a_bad_payload_is_refused_and_nothing_is_stored(changes: dict[str, Any]) -> None:
    with pytest.raises(ApplicationError) as error:
        event_receive(envelope(published(**changes)))
    assert error.value.extra["code"] == "invalid_event"
    assert error.value.extra["problems"]
    assert CatalogItem.objects.count() == 0
    assert InboxEvent.objects.count() == 0  # so the sender's retry is not seen as a duplicate


def test_a_missing_field_is_named_in_the_problems() -> None:
    payload = published()
    del payload["title"]
    with pytest.raises(ApplicationError) as error:
        event_receive(envelope(payload))
    assert any(p.startswith("title") for p in error.value.extra["problems"])


def test_an_unknown_type_or_a_broken_envelope_is_refused() -> None:
    good = envelope(published())
    cases = [
        (envelope(published(), "product.exploded"), "unknown_event_type"),
        (envelope(published(), "product.updated"), "unknown_event_type"),  # not in the contract
        (good | {"type": None}, "unknown_event_type"),
        (good | {"event_id": "nope"}, "invalid_event"),
        ({k: v for k, v in good.items() if k != "event_id"}, "invalid_event"),
        (good | {"payload": "text"}, "invalid_event"),
        (good | {"version": 0}, "invalid_event"),
        (good | {"aggregate": {"type": "vendor", "id": str(PRODUCT_ID)}}, "invalid_event"),
        (good | {"aggregate": {"type": "product", "id": str(uuid.uuid4())}}, "invalid_event"),
    ]
    for bad, code in cases:
        with pytest.raises(ApplicationError) as error:
            event_receive(bad)
        assert error.value.extra["code"] == code, bad
    assert InboxEvent.objects.count() == 0


def test_the_sender_may_add_fields_we_do_not_know() -> None:
    assert event_receive(envelope(published(brand_new_field="x"))) == "accepted"
