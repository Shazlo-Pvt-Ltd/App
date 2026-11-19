"""The sweep that finds products without an embedding, and the memory of what the job gave up on.

The publish event queues an embedding itself. A queued message can be lost, and a product with
no embedding never reaches the feed, so something must find those products. These tests check
what it finds, what it leaves alone, and that it cannot loop on a photo that never works.
"""

from datetime import datetime, timedelta
from typing import Any

import pytest
from django.utils import timezone

from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.selectors import EMBEDDING_GRACE, EMBEDDING_RETRY_AFTER, embedding_candidates
from shazlo.catalog.services import embedding_failure_record, embeddings_requeue
from shazlo.catalog.tasks import embed_missing_products, embed_product
from shazlo.catalog.tests.factories import CatalogItemFactory, ProductEmbeddingFactory, unit_vector
from shazlo.integrations.modal import EmbeddingRejected, EmbeddingUnavailable

pytestmark = pytest.mark.django_db

PHOTO = [{"url": "https://img.test/a.jpg", "position": 0}]


def product(age: timedelta = timedelta(hours=1), **fields: Any) -> CatalogItem:
    """An approved product last touched `age` ago, with a photo and (by default) no embedding."""
    fields.setdefault("images", PHOTO)
    item = CatalogItemFactory.create(**fields)
    CatalogItem.objects.filter(pk=item.pk).update(updated_at=timezone.now() - age)
    item.refresh_from_db()
    return item


def embedded(version: str, **fields: Any) -> CatalogItem:
    """A product that is in the feed with a vector made by `version`."""
    item = product(feed_eligible=True, **fields)
    ProductEmbeddingFactory.create(product=item, model_version=version)
    return item


def found(now: datetime | None = None, limit: int = 100) -> set[str]:
    queued: list[str] = []
    embeddings_requeue(queued.append, limit, now)
    return set(queued)


# --- what the sweep finds -----------------------------------------------------------------


def test_it_finds_an_approved_product_that_has_no_embedding() -> None:
    item = product()
    assert found() == {str(item.pk)}


def test_it_leaves_a_product_that_is_already_in_the_feed() -> None:
    embedded("stand-in")  # the service is off in tests: a stand-in vector is all there is
    assert found() == set()


def test_it_leaves_a_hidden_product() -> None:
    product(status=CatalogItem.Status.HIDDEN)
    assert found() == set()


def test_it_leaves_a_product_whose_own_event_is_still_working() -> None:
    fresh = product(age=EMBEDDING_GRACE - timedelta(minutes=1))
    old = product(age=EMBEDDING_GRACE + timedelta(minutes=1))
    assert found() == {str(old.pk)}
    assert str(fresh.pk) not in found()


def test_looking_twice_finds_the_same_products_and_changes_nothing() -> None:
    item = product()
    now = timezone.now()
    first = [i.pk for i in embedding_candidates(now, 100)]
    assert first == [i.pk for i in embedding_candidates(now, 100)] == [item.pk]
    item.refresh_from_db()
    assert (item.embedding_failed_at, item.embedding_queued_at) == (None, None)


def test_a_second_run_leaves_what_the_first_queued_to_its_job() -> None:
    item = product()
    assert found() == {str(item.pk)}
    assert found() == set()


def test_it_takes_the_oldest_first_and_no_more_than_the_limit() -> None:
    newest = product(age=timedelta(hours=1))
    oldest = product(age=timedelta(hours=5))
    middle = product(age=timedelta(hours=3))
    assert found(limit=2) == {str(oldest.pk), str(middle.pk)}
    assert found(limit=2) == {str(newest.pk)}  # the next run takes the rest


# --- vectors made by the stand-in or an older model ---------------------------------------


def test_with_the_real_service_on_a_stand_in_vector_is_due_a_redo(settings: Any) -> None:
    settings.USE_MODAL = True
    fake = embedded("stand-in")
    old_model = embedded("clip-v0")
    embedded("clip-v1")  # current: left alone
    assert found() == {str(fake.pk), str(old_model.pk)}


def test_with_the_service_off_nothing_is_redone(settings: Any) -> None:
    """Every vector is a stand-in then, and demo data has hand-made ones: leave them be."""
    settings.USE_MODAL = False
    embedded("demo-v1")
    embedded("clip-v1")
    assert found() == set()


# --- not trying for ever ------------------------------------------------------------------


def test_a_product_the_job_gave_up_on_is_left_alone_for_a_day() -> None:
    now = timezone.now()
    item = product()
    embedding_failure_record(item.pk, now - EMBEDDING_RETRY_AFTER + timedelta(minutes=1))
    assert found(now) == set()


def test_after_a_day_it_is_tried_again() -> None:
    now = timezone.now()
    item = product()
    embedding_failure_record(item.pk, now - EMBEDDING_RETRY_AFTER - timedelta(minutes=1))
    assert found(now) == {str(item.pk)}


@pytest.mark.parametrize("images", [[], [{"url": ""}], ["junk"], [{"position": 0}]])
def test_a_product_with_no_usable_photo_is_not_queued_and_is_not_found_again_at_once(
    images: list[Any],
) -> None:
    item = product(images=images)
    assert found() == set()
    item.refresh_from_db()
    assert item.embedding_failed_at is not None
    assert embedding_candidates(timezone.now(), 100) == []


# --- the task, and what the job remembers --------------------------------------------------


def test_the_sweep_task_gets_a_product_into_the_feed() -> None:
    item = product()
    assert embed_missing_products.apply().result == 1  # eager: the queued job runs at once
    item.refresh_from_db()
    assert item.feed_eligible is True
    assert ProductEmbedding.objects.get(product=item).model_version == "stand-in"
    assert embed_missing_products.apply().result == 0  # nothing left to do


def test_a_photo_that_can_never_be_embedded_is_remembered(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = product()

    def rejects(url: str) -> list[float]:
        raise EmbeddingRejected("not an image")

    monkeypatch.setattr("shazlo.catalog.services.embed_image", rejects)
    assert embed_product.apply(args=(str(item.pk),)).successful()
    item.refresh_from_db()
    assert item.embedding_failed_at is not None
    assert found() == set()


def test_a_service_that_stays_down_through_every_retry_is_remembered(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = product()
    calls: list[str] = []

    def down(url: str) -> list[float]:
        calls.append(url)
        raise EmbeddingUnavailable("503")

    monkeypatch.setattr("shazlo.catalog.services.embed_image", down)
    assert not embed_product.apply(args=(str(item.pk),)).successful()
    assert len(calls) == 9  # the first try and the eight retries the task allows
    assert embed_product.max_retries == 8  # type: ignore[attr-defined]
    item.refresh_from_db()
    assert item.embedding_failed_at is not None
    assert found() == set()  # not straight back into the queue


def test_a_success_clears_the_memory_of_an_earlier_failure() -> None:
    item = product()
    embedding_failure_record(item.pk)
    assert embed_product.apply(args=(str(item.pk),)).successful()
    item.refresh_from_db()
    assert item.feed_eligible is True
    assert item.embedding_failed_at is None


def test_a_redo_that_fails_keeps_the_old_vector_in_the_feed(
    monkeypatch: pytest.MonkeyPatch, settings: Any
) -> None:
    settings.USE_MODAL = True
    item = embedded("stand-in")

    def down(url: str) -> list[float]:
        raise EmbeddingUnavailable("503")

    monkeypatch.setattr("shazlo.catalog.services.embed_image", down)
    embed_product.apply(args=(str(item.pk),))
    item.refresh_from_db()
    assert item.feed_eligible is True  # a worse vector beats a product that vanished
    assert ProductEmbedding.objects.get(product=item).embedding == unit_vector(0)


def test_the_sweep_is_on_the_schedule() -> None:
    from config.celery import app

    entries = [e for e in app.conf["CELERY_BEAT_SCHEDULE"].values() if "embed_missing" in e["task"]]
    assert [e["schedule"] for e in entries] == [300.0]
