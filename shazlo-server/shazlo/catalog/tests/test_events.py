"""Events from the vendor-admin service: published, updated, unpublished."""

import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from typing import Any

import pytest

from shazlo.catalog.events import event_receive
from shazlo.catalog.models import CatalogItem, InboxEvent, ProductEmbedding
from shazlo.core.exceptions import ApplicationError

pytestmark = pytest.mark.django_db

Capture = Callable[..., AbstractContextManager[list[Callable[[], None]]]]

PRODUCT_ID = uuid.UUID("11111111-1111-1111-1111-111111111111")
VENDOR_ID = uuid.UUID("22222222-2222-2222-2222-222222222222")


def published(**changes: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "product_id": str(PRODUCT_ID),
        "vendor_id": str(VENDOR_ID),
        "vendor_name": "Asha Textiles",
        "commission_bps": 1500,
        "title": "Block-print kurta",
        "description": "Hand block printed.",
        "category_slug": "kurtas",
        "category_name": "Kurtas",
        "gender": "women",
        "fabric": "Cotton",
        "attributes": {"fit": "relaxed"},
        "min_price_paise": 129900,
        "max_price_paise": 149900,
        "images": [
            {"url": "https://img.test/back.jpg", "angle": "back", "position": 1},
            {"url": "https://img.test/front.jpg", "angle": "front", "position": 0},
        ],
        "variants": [
            {
                "variant_id": str(uuid.UUID(int=1)),
                "size": "M",
                "color": "Indigo",
                "price_paise": 129900,
                "mrp_paise": 159900,
                "is_active": True,
            },
            {
                "variant_id": str(uuid.UUID(int=2)),
                "size": "L",
                "color": "Indigo",
                "price_paise": 149900,
                "mrp_paise": 159900,
                "is_active": False,
            },
        ],
        "returnable": True,
        "return_window_days": 7,
        "version": 1,
    }
    return payload | changes


def envelope(
    payload: dict[str, Any],
    type: str = "product.published",  # noqa: A002
    event_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    return {
        "event_id": str(event_id or uuid.uuid4()),
        "type": type,
        "version": 1,
        "occurred_at": "2026-10-28T10:00:00+00:00",
        "producer": "vendor-admin",
        "payload": payload,
    }


def unpublished(version: int, reason: str = "archived") -> dict[str, Any]:
    return envelope(
        {"product_id": str(PRODUCT_ID), "reason": reason, "version": version},
        "product.unpublished",
    )


def item() -> CatalogItem:
    return CatalogItem.objects.get(pk=PRODUCT_ID)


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
        "Asha Textiles",
        1500,
    )
    assert (stored.title, stored.gender, stored.fabric) == ("Block-print kurta", "women", "Cotton")
    assert (stored.min_price_paise, stored.max_price_paise) == (129900, 149900)
    assert stored.attributes == {"fit": "relaxed"}
    assert stored.source_updated_at is not None
    assert [i["angle"] for i in stored.images] == ["front", "back"]  # by position
    assert [v["id"] for v in stored.variants] == [str(uuid.UUID(int=1))]  # inactive dropped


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


def test_a_product_without_photos_is_stored_but_not_embedded(
    django_capture_on_commit_callbacks: Capture,
) -> None:
    with django_capture_on_commit_callbacks(execute=True) as callbacks:
        event_receive(envelope(published(images=[])))
    assert callbacks == []
    assert item().feed_eligible is False


# --- repeats and old events ---------------------------------------------------------------


def test_the_same_event_twice_changes_nothing_the_second_time() -> None:
    event_id = uuid.uuid4()
    assert event_receive(envelope(published(), event_id=event_id)) == "accepted"
    again = envelope(published(title="Changed", version=2), event_id=event_id)
    assert event_receive(again) == "duplicate"
    assert item().title == "Block-print kurta"
    assert InboxEvent.objects.count() == 1


def test_an_event_that_is_not_newer_is_stale_and_changes_nothing() -> None:
    event_receive(envelope(published(version=3)))
    for older in (3, 2):
        assert event_receive(envelope(published(title="Old", version=older))) == "stale"
    assert (item().title, item().version) == ("Block-print kurta", 3)
    assert InboxEvent.objects.filter(outcome="stale").count() == 2


def test_a_newer_update_replaces_the_details(django_capture_on_commit_callbacks: Capture) -> None:
    publish_and_embed(django_capture_on_commit_callbacks)
    with django_capture_on_commit_callbacks(execute=False) as callbacks:
        status = event_receive(
            envelope(
                published(title="Better kurta", min_price_paise=99900, version=2),
                "product.updated",
            )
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
    new_images = [{"url": "https://img.test/new.jpg", "angle": "front", "position": 0}]
    with django_capture_on_commit_callbacks(execute=False) as callbacks:
        event_receive(envelope(published(images=new_images, version=2), "product.updated"))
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
        event_receive(envelope(published(version=3), "product.published"))
    assert (item().status, item().feed_eligible) == ("approved", True)
    assert callbacks == []


# --- bad input ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "changes",
    [
        {"gender": "robots"},
        {"min_price_paise": 200000, "max_price_paise": 100000},
        {"commission_bps": 10001},
        {"version": 0},
        {"title": ""},
        {"product_id": "not-a-uuid"},
        {"variants": [{"variant_id": str(uuid.uuid4()), "price_paise": -1, "mrp_paise": 1}]},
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
    cases = [
        (envelope(published(), "product.exploded"), "unknown_event_type"),
        (envelope(published()) | {"type": None}, "unknown_event_type"),
        (envelope(published()) | {"event_id": "nope"}, "invalid_event"),
        ({k: v for k, v in envelope(published()).items() if k != "event_id"}, "invalid_event"),
        (envelope(published()) | {"payload": "text"}, "invalid_event"),
    ]
    for bad, code in cases:
        with pytest.raises(ApplicationError) as error:
            event_receive(bad)
        assert error.value.extra["code"] == code
    assert InboxEvent.objects.count() == 0


def test_the_sender_may_add_fields_we_do_not_know() -> None:
    assert event_receive(envelope(published(brand_new_field="x"))) == "accepted"
