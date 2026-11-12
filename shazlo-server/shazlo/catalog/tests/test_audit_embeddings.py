"""Regression tests for the audit of the embedding job and its sweep, done after #68 merged.

Grouped by finding. Unless a test says otherwise, it fails on the code as #68 merged it.
"""

import re
from datetime import datetime, timedelta
from io import StringIO
from typing import Any

import httpx
import pytest
from django.core.management import call_command
from django.db import DataError, connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from shazlo.catalog.graphql import images_of
from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.selectors import EMBEDDING_JOB_WINDOW, embedding_candidates
from shazlo.catalog.services import _first_image_url, embedding_store, embeddings_requeue
from shazlo.catalog.tasks import embed_missing_products, embed_product
from shazlo.catalog.tests.factories import CatalogItemFactory, ProductEmbeddingFactory, unit_vector
from shazlo.integrations import modal
from shazlo.integrations.modal import EmbeddingRejected, EmbeddingUnavailable, embed_image

pytestmark = pytest.mark.django_db

A = "https://img.test/a.jpg"
B = "https://img.test/b.jpg"


def product(age: timedelta = timedelta(hours=1), **fields: Any) -> CatalogItem:
    """An approved product last touched `age` ago, with a photo and (by default) no embedding."""
    fields.setdefault("images", [{"url": A, "position": 0}])
    item = CatalogItemFactory.create(**fields)
    CatalogItem.objects.filter(pk=item.pk).update(updated_at=timezone.now() - age)
    item.refresh_from_db()
    return item


def embedded(version: str, url: str = A, age: timedelta = timedelta(hours=1)) -> CatalogItem:
    """A product in the feed whose vector was made from `url` by `version`."""
    item = product(age=age, feed_eligible=True, images=[{"url": url, "position": 0}])
    ProductEmbeddingFactory.create(product=item, model_version=version, source_image_url=url)
    return item


def found(now: datetime | None = None, limit: int = 100) -> set[str]:
    """What one sweep run queues."""
    queued: list[str] = []
    embeddings_requeue(queued.append, limit, now)
    return set(queued)


@pytest.fixture
def service(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Stands in for the embedding service; records each photo sent to it."""
    calls: list[str] = []

    def fake(url: str) -> list[float]:
        calls.append(url)
        return unit_vector(7)

    monkeypatch.setattr("shazlo.catalog.services.embed_image", fake)
    return calls


@pytest.fixture
def live(settings: Any) -> None:
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = "https://modal.test/embed"
    settings.MODAL_TOKEN = ""


def answer_with(monkeypatch: pytest.MonkeyPatch, response: httpx.Response) -> list[str]:
    """Make the real client's HTTP call answer `response`; records each call."""
    calls: list[str] = []

    def post(url: str, **kwargs: Any) -> httpx.Response:
        calls.append(kwargs["params"]["image_url"])
        return response

    monkeypatch.setattr(modal.httpx, "post", post)
    return calls


# --- 1. one job per product at a time -----------------------------------------------------
# embed_product retries for about two hours while the service is down. The sweep used to start
# another job for the same product every five minutes meanwhile: 12 to 24 chains of up to 9
# calls each, in exactly the outage that makes them fail.


def test_a_product_the_sweep_queued_is_left_alone_while_its_job_may_still_run() -> None:
    now = timezone.now()
    item = product()
    assert found(now) == {str(item.pk)}
    for later in (5, 10, 30, 60, 120, 170):
        assert found(now + timedelta(minutes=later)) == set(), later
    # A queued message can be lost: then the product is found again, once the job is surely over.
    assert found(now + EMBEDDING_JOB_WINDOW + timedelta(seconds=1)) == {str(item.pk)}


def test_the_first_try_of_a_job_marks_the_product_and_a_retry_does_not_move_the_mark(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The publish event queues the job directly, so the job marks the product itself."""
    item = product()
    touched = item.updated_at
    monkeypatch.setattr("shazlo.catalog.tasks.embedding_store", lambda product_id: False)
    before = timezone.now()
    assert embed_product.apply(args=(str(item.pk),)).successful()
    item.refresh_from_db()
    mark = item.embedding_queued_at
    assert mark is not None and mark >= before
    assert item.updated_at == touched  # the sweep's order and grace period are not disturbed
    assert found() == set()  # the sweep leaves the product to that job

    assert embed_product.apply(args=(str(item.pk),), retries=3).successful()
    item.refresh_from_db()
    assert item.embedding_queued_at == mark


def test_the_hold_outlasts_the_longest_retry_chain() -> None:
    """Passes on #68 too (it had neither): keeps EMBEDDING_JOB_WINDOW in step with the task."""
    task: Any = embed_product
    waits = sum(
        min(task.retry_backoff_max, task.retry_backoff * 2**retry)
        for retry in range(task.max_retries)
    )
    tries = (task.max_retries + 1) * task.time_limit
    assert timedelta(seconds=waits + tries) < EMBEDDING_JOB_WINDOW


def test_when_the_broker_fails_part_way_what_went_out_is_marked_and_the_rest_is_not() -> None:
    oldest = product(age=timedelta(hours=5))
    middle = product(age=timedelta(hours=3))
    newest = product(age=timedelta(hours=1))
    sent: list[str] = []

    def enqueue(product_id: str) -> None:
        if len(sent) == 2:
            raise ConnectionError("broker down")
        sent.append(product_id)

    with pytest.raises(ConnectionError):
        embeddings_requeue(enqueue)
    marks = dict(CatalogItem.objects.values_list("pk", "embedding_queued_at"))
    assert marks[oldest.pk] is not None and marks[middle.pk] is not None
    assert marks[newest.pk] is None
    assert found() == {str(newest.pk)}


def test_the_inline_command_leaves_no_mark_so_the_sweep_can_try_later(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = product()

    def down(url: str) -> list[float]:
        raise EmbeddingUnavailable("503")

    monkeypatch.setattr("shazlo.catalog.services.embed_image", down)
    call_command("embed_missing", "--inline", stdout=StringIO(), stderr=StringIO())
    item.refresh_from_db()
    assert item.embedding_queued_at is None
    assert found() == {str(item.pk)}


def test_the_sweep_task_marks_what_it_queued(monkeypatch: pytest.MonkeyPatch) -> None:
    item = product()
    queued: list[str] = []
    monkeypatch.setattr(embed_product, "delay", queued.append)
    assert embed_missing_products.apply().result == 1
    assert queued == [str(item.pk)]
    item.refresh_from_db()
    assert item.embedding_queued_at is not None
    assert embed_missing_products.apply().result == 0


# --- 2. a second job does not pay for another call ----------------------------------------


def test_a_second_job_for_the_same_photo_does_not_call_the_service_again(
    service: list[str],
) -> None:
    item = product()
    assert embedding_store(item.pk) is True
    item.refresh_from_db()
    touched = item.updated_at
    assert embedding_store(item.pk) is True
    assert service == [A]
    item.refresh_from_db()
    assert item.updated_at == touched  # nothing was written either


def test_a_product_republished_with_its_old_photo_comes_back_without_a_call(
    service: list[str],
) -> None:
    item = embedded("stand-in")
    CatalogItem.objects.filter(pk=item.pk).update(feed_eligible=False)  # hidden, then approved
    assert embedding_store(item.pk) is True
    assert service == []
    item.refresh_from_db()
    assert item.feed_eligible is True


def test_an_earlier_failure_is_cleared_even_without_a_call(service: list[str]) -> None:
    item = embedded("stand-in")
    CatalogItem.objects.filter(pk=item.pk).update(embedding_failed_at=timezone.now())
    assert embedding_store(item.pk) is True
    assert service == []
    item.refresh_from_db()
    assert item.embedding_failed_at is None


def test_a_new_photo_is_still_embedded(service: list[str]) -> None:
    """Passes on #68 too: the shortcut must not stop a real change."""
    item = embedded("stand-in", url=A)
    CatalogItem.objects.filter(pk=item.pk).update(images=[{"url": B, "position": 0}])
    assert embedding_store(item.pk) is True
    assert service == [B]
    assert ProductEmbedding.objects.get(product=item).source_image_url == B


def test_a_vector_from_another_model_is_still_replaced(service: list[str], live: None) -> None:
    """Passes on #68 too: switching to the real model must redo stand-in vectors."""
    item = embedded("stand-in")
    assert embedding_store(item.pk) is True
    assert service == [A]
    assert ProductEmbedding.objects.get(product=item).model_version == modal.MODEL_VERSION


# --- 3. the sweep reads through indexes, not the whole catalog ----------------------------


def test_with_the_real_service_on_both_kinds_come_back_oldest_first_together(live: None) -> None:
    """Passes on #68 too: guards the merge of the two queries that replaced its one."""
    missing_5h = product(age=timedelta(hours=5))
    stale_4h = embedded("stand-in", age=timedelta(hours=4))
    missing_3h = product(age=timedelta(hours=3))
    embedded("stand-in", age=timedelta(hours=2))
    embedded(modal.MODEL_VERSION, age=timedelta(hours=6))  # current: never a candidate
    now = timezone.now()
    assert [i.pk for i in embedding_candidates(now, 3)] == [
        missing_5h.pk,
        stale_4h.pk,
        missing_3h.pk,
    ]
    assert len(embedding_candidates(now, 100)) == 4


TABLES = (CatalogItem._meta.db_table, ProductEmbedding._meta.db_table)


def _plans(live_on: bool, settings: Any) -> list[str]:
    """The query plans of one sweep lookup, with sequential scans priced out: any table the
    query can only read in full still shows a Seq Scan."""
    settings.USE_MODAL = live_on
    settings.MODAL_EMBED_URL = "https://modal.test/embed"
    for _ in range(30):
        product()
        embedded(modal.MODEL_VERSION)
    with connection.cursor() as cursor:
        for table in TABLES:
            cursor.execute(f"ANALYZE {table}")
    with CaptureQueriesContext(connection) as captured:
        embedding_candidates(timezone.now(), 100)
    plans = []
    with connection.cursor() as cursor:
        cursor.execute("SET LOCAL enable_seqscan = off")
        for query in captured.captured_queries:
            cursor.execute("EXPLAIN " + query["sql"])
            plans.append("\n".join(row[0] for row in cursor.fetchall()))
    return plans


def test_the_sweep_reads_through_its_indexes(settings: Any) -> None:
    plans = _plans(True, settings)
    assert len(plans) == 2
    missing, other_model = plans
    assert "catalog_item_needs_embed_idx" in missing
    assert "product_embedding_model_idx" in other_model
    for plan in plans:
        assert not re.search(rf"Seq Scan on ({'|'.join(TABLES)})", plan), plan


def test_with_the_service_off_the_sweep_is_one_indexed_query(settings: Any) -> None:
    plans = _plans(False, settings)
    assert len(plans) == 1
    assert "catalog_item_needs_embed_idx" in plans[0]


# --- 4. a failure nobody planned for is remembered ----------------------------------------


def test_a_job_that_fails_unexpectedly_is_remembered_and_logged(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    item = product()

    def broken(product_id: Any) -> bool:
        raise DataError("NaN not allowed in vector")

    monkeypatch.setattr("shazlo.catalog.tasks.embedding_store", broken)
    assert not embed_product.apply(args=(str(item.pk),)).successful()
    item.refresh_from_db()
    assert item.embedding_failed_at is not None
    assert "embedding failed unexpectedly" in caplog.text
    assert found() == set()  # held for a day, not retried every five minutes


def test_noting_a_failure_that_itself_fails_is_logged_not_raised(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """Passes on #68 too for this shape; guards the new catch-all from masking the cause."""
    item = product()

    def broken(product_id: Any) -> bool:
        raise DataError("boom")

    def database_down(*args: Any, **kwargs: Any) -> None:
        raise ConnectionError("database down")

    monkeypatch.setattr("shazlo.catalog.tasks.embedding_store", broken)
    monkeypatch.setattr("shazlo.catalog.tasks.embedding_failure_record", database_down)
    result = embed_product.apply(args=(str(item.pk),))
    assert isinstance(result.result, DataError)  # the real cause is what the task reports
    assert "could not note the embedding failure" in caplog.text


@pytest.mark.parametrize("bad", ["NaN", "Infinity", "-Infinity"])
def test_numbers_that_are_not_finite_are_rejected_before_they_reach_the_database(
    monkeypatch: pytest.MonkeyPatch, live: None, bad: str
) -> None:
    body = '{"embedding": [' + ", ".join([bad] + ["0.0"] * 511) + "]}"
    answer_with(monkeypatch, httpx.Response(200, content=body.encode()))
    with pytest.raises(EmbeddingRejected):
        embed_image(A)

    item = product()
    assert embed_product.apply(args=(str(item.pk),)).successful()
    item.refresh_from_db()
    assert item.embedding_failed_at is not None
    assert not ProductEmbedding.objects.filter(product=item).exists()


# --- 5. a malformed photo list cannot stop the sweep --------------------------------------


@pytest.mark.parametrize(
    "images",
    [
        [{"url": A, "position": None}, {"url": B, "position": 1}],
        [{"url": B, "position": None}, {"url": A, "position": 0}],
        [{"url": A, "position": "0"}, {"url": B, "position": 0}],
        [{"url": A, "position": 2.5}, {"url": B}],
        [{"url": A, "position": 3}, {"url": B}],
        [{"url": B, "position": 1}, {"url": A, "position": 1}],  # a tie: the earlier one
        [{"url": A, "position": True}, {"url": B, "position": 0}],
        [{"url": 7, "position": 0}, {"url": B, "position": 5}],
        {"url": A},
        "junk",
        [],
    ],
)
def test_the_photo_embedded_is_the_photo_the_app_shows_first(images: Any) -> None:
    item = CatalogItemFactory.create(images=images)
    shown = images_of(item)
    assert _first_image_url(item) == (shown[0].url if shown else "")


def test_one_product_with_a_broken_photo_list_does_not_stop_the_sweep() -> None:
    broken = product(images=[{"url": A, "position": None}, {"url": B, "position": 1}])
    fine = product()
    assert found() == {str(broken.pk), str(fine.pk)}


# --- 6. a status about the service does not blame the photo -------------------------------


@pytest.mark.parametrize("status", [401, 403, 404, 408])
def test_a_misconfigured_service_is_retried_instead_of_holding_the_product_for_a_day(
    monkeypatch: pytest.MonkeyPatch, live: None, status: int
) -> None:
    item = product()
    calls = answer_with(monkeypatch, httpx.Response(status))
    assert not embed_product.apply(args=(str(item.pk),)).successful()
    assert len(calls) == 9  # the first try and every retry, as for any outage


# --- 7. time limits -----------------------------------------------------------------------


def test_both_tasks_have_a_time_limit() -> None:
    from config.celery import app

    task: Any = embed_product
    sweep: Any = embed_missing_products
    assert task.time_limit and task.time_limit > modal.TIMEOUT_SECONDS
    schedule = next(
        e["schedule"]
        for e in app.conf["CELERY_BEAT_SCHEDULE"].values()
        if e["task"].endswith("embed_missing_products")
    )
    assert sweep.time_limit and sweep.time_limit < schedule
