"""Regression tests for the audit of the embedding job and its sweep, done after #68 merged.

Grouped by finding, then the problems the independent reviews of the first fix found. Unless a
test says otherwise, it fails on the code as #68 merged it.
"""

import contextlib
import gzip
import json
import math
import re
import threading
import tracemalloc
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import StringIO
from typing import Any
from unittest.mock import Mock

import httpx
import pytest
from celery.exceptions import SoftTimeLimitExceeded
from django.core.management import call_command
from django.db import DataError, InterfaceError, OperationalError, connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from shazlo.catalog import tasks
from shazlo.catalog.graphql import images_of
from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.selectors import EMBEDDING_JOB_WINDOW, embedding_candidates
from shazlo.catalog.services import _first_image_url, embedding_store, embeddings_requeue
from shazlo.catalog.tasks import embed_missing_products, embed_product
from shazlo.catalog.tests.factories import CatalogItemFactory, ProductEmbeddingFactory, unit_vector
from shazlo.integrations import modal
from shazlo.integrations.modal import EmbeddingUnavailable, embed_image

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

    @contextmanager
    def stream(method: str, url: str, **kwargs: Any) -> Iterator[httpx.Response]:
        calls.append(kwargs["params"]["image_url"])
        yield response

    monkeypatch.setattr(modal.httpx, "stream", stream)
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


# Every other index on the two tables except the primary keys. Which index the planner prefers
# depends on table statistics, and those differ from run to run (a tiny test table can make a
# bitmap scan on the status index plus a sort look cheapest; ANALYZE's page counts even survive a
# rolled-back test). Whether a query *can* use its index does not: with these dropped, inside the
# test's transaction so they come back after, and sequential scans priced out, a query its index
# cannot serve shows a Seq Scan or a full primary-key scan instead.
COMPETING_INDEXES = (
    "catalog_item_status_idx",
    "catalog_item_vendor_idx",
    "catalog_item_feed_idx",
    "catalog_item_variants_gin",
    "product_embedding_hnsw",
)


def _plans(live_on: bool, settings: Any) -> list[str]:
    """The query plans of one sweep lookup, with only the sweep's own indexes to choose from."""
    settings.USE_MODAL = live_on
    settings.MODAL_EMBED_URL = "https://modal.test/embed"
    for _ in range(30):
        product()
        embedded(modal.MODEL_VERSION)
    with connection.cursor() as cursor:
        for index in COMPETING_INDEXES:
            cursor.execute(f"DROP INDEX {index}")
        # Real statistics for these rows (every vector current), not the planner's default guess
        # that two thirds of rows match "any other model".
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
    assert len(plans) == 3
    missing, failed, other_model = plans
    assert "catalog_item_needs_embed_idx" in missing
    assert "catalog_item_embed_failed_idx" in failed
    assert "product_embedding_model_idx" in other_model
    for plan in plans:
        assert not re.search(rf"Seq Scan on ({'|'.join(TABLES)})", plan), plan


def test_with_the_service_off_the_sweep_is_two_indexed_queries(settings: Any) -> None:
    plans = _plans(False, settings)
    assert len(plans) == 2
    assert "catalog_item_needs_embed_idx" in plans[0]
    assert "catalog_item_embed_failed_idx" in plans[1]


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


def vector_text(first: str, rest: str = "0.0") -> bytes:
    """A success answer whose first number is `first` (as JSON text) and the other 511 `rest`."""
    return ('{"embedding": [' + ", ".join([first] + [rest] * 511) + "]}").encode()


@pytest.mark.parametrize("bad", ["NaN", "Infinity", "-Infinity"])
def test_numbers_that_are_not_finite_never_reach_the_database(
    monkeypatch: pytest.MonkeyPatch, live: None, bad: str
) -> None:
    answer_with(monkeypatch, httpx.Response(200, content=vector_text(bad)))
    with pytest.raises(EmbeddingUnavailable):
        embed_image(A)

    item = product()
    assert not embed_product.apply(args=(str(item.pk),)).successful()  # retried, then held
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


@pytest.mark.parametrize("status", [401, 403, 404, 408, 301, 302, 307, 308])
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


# === after the independent reviews of the first fix ========================================
# --- the embed_missing command sees products whose job is stuck in a queue ---------------


def _sweep_while_the_embeddings_worker_is_down(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(embed_product, "delay", lambda product_id: None)  # sits in the queue
    assert embed_missing_products.apply().result == 1


def test_a_dry_run_counts_products_whose_job_is_queued_but_not_done(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    product()
    _sweep_while_the_embeddings_worker_is_down(monkeypatch)
    out = StringIO()
    call_command("embed_missing", "--dry-run", stdout=out)
    assert "0 product(s) waiting" in out.getvalue()
    assert "1 more with a job queued in the last 3 h" in out.getvalue()


def test_inline_embeds_a_product_whose_job_is_stuck_in_the_queue(
    monkeypatch: pytest.MonkeyPatch, service: list[str]
) -> None:
    item = product()
    _sweep_while_the_embeddings_worker_is_down(monkeypatch)
    call_command("embed_missing", "--inline", stdout=StringIO(), stderr=StringIO())
    item.refresh_from_db()
    assert item.feed_eligible is True
    assert service == [A]


def test_inline_goes_on_past_a_product_that_fails_unexpectedly(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bad = product(age=timedelta(hours=5), images=[{"url": B, "position": 0}])
    good = product(age=timedelta(hours=1))

    def service(url: str) -> list[float]:
        # Past the client's own checks on purpose: pgvector refuses a number this large.
        return [1e39] + [0.0] * 511 if url == B else unit_vector(7)

    monkeypatch.setattr("shazlo.catalog.services.embed_image", service)
    err = StringIO()
    call_command("embed_missing", "--inline", stdout=StringIO(), stderr=err)
    good.refresh_from_db()
    bad.refresh_from_db()
    assert good.feed_eligible is True
    assert bad.embedding_failed_at is not None
    assert f"{bad.pk}: failed: DataError" in err.getvalue()


# --- a slow try or a database blip is retried, not held for a day --------------------------


def _first_try_fails_with(monkeypatch: pytest.MonkeyPatch, error: Exception) -> list[str]:
    tries: list[str] = []
    real: Callable[..., bool] = tasks.embedding_store

    def flaky(product_id: Any) -> bool:
        tries.append(str(product_id))
        if len(tries) == 1:
            raise error
        return real(product_id)

    monkeypatch.setattr("shazlo.catalog.tasks.embedding_store", flaky)
    return tries


@pytest.mark.parametrize(
    "error",
    [
        SoftTimeLimitExceeded(),
        OperationalError("server closed the connection unexpectedly"),
        InterfaceError("connection already closed"),
    ],
)
def test_a_try_that_fails_for_a_passing_reason_is_retried(
    monkeypatch: pytest.MonkeyPatch, error: Exception
) -> None:
    item = product()
    tries = _first_try_fails_with(monkeypatch, error)
    assert embed_product.apply(args=(str(item.pk),)).successful()
    assert len(tries) == 2
    item.refresh_from_db()
    assert (item.feed_eligible, item.embedding_failed_at) == (True, None)


def test_the_soft_time_limit_comes_before_the_hard_one() -> None:
    """A hard kill skips on_failure and every retry; the soft limit turns a slow try into one."""
    task: Any = embed_product
    assert SoftTimeLimitExceeded in task.autoretry_for
    assert modal.TIMEOUT_SECONDS < task.soft_time_limit < task.time_limit


def test_a_worker_killed_mid_job_does_not_get_the_same_message_straight_back() -> None:
    """Out of memory, say: redelivering at once, with no backoff and no count, could loop for
    ever. The message is dropped and the sweep finds the product after EMBEDDING_JOB_WINDOW."""
    from billiard.einfo import ExceptionInfo
    from billiard.exceptions import WorkerLostError
    from celery.contrib.testing.mocks import TaskMessage
    from celery.worker.request import Request

    from config.celery import app

    message = TaskMessage(embed_product.name, args=("00000000-0000-0000-0000-000000000001",))
    on_reject, on_ack = Mock(), Mock()
    request = Request(message, app=app, task=embed_product, on_reject=on_reject, on_ack=on_ack)
    try:
        raise WorkerLostError("Worker exited prematurely: signal 9 (SIGKILL)")
    except WorkerLostError:
        request.on_failure(ExceptionInfo())
    assert not any(call.args[-1] is True for call in on_reject.call_args_list)  # not requeued
    assert on_ack.called


# --- two sweep runs at once queue a product once -------------------------------------------


def test_two_sweep_runs_that_looked_at_the_same_moment_queue_a_product_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = product()
    seen_by_both = embedding_candidates(timezone.now(), 100)
    monkeypatch.setattr(
        "shazlo.catalog.services.embedding_candidates", lambda *a, **k: list(seen_by_both)
    )
    first: list[str] = []
    second: list[str] = []
    embeddings_requeue(first.append)
    embeddings_requeue(second.append)
    assert (first, second) == ([str(item.pk)], [])


# --- an answer the feed could not use is never stored --------------------------------------


@pytest.mark.parametrize(
    "first",
    [
        "1e39",  # finite, but too large for pgvector's 4-byte floats
        "1" + "0" * 400,  # an integer too large to be a float at all
        "true",
        "null",
        '"0.5"',
        "10000.0",  # a vector of length 10000: it would pull the catalog's average its way
        "0.0",  # length 0: no direction at all
        "1.02",  # 2% off length 1: more than float32 rounding, so the contract changed
    ],
)
def test_an_answer_the_feed_could_not_use_is_refused(
    monkeypatch: pytest.MonkeyPatch, live: None, first: str
) -> None:
    answer_with(monkeypatch, httpx.Response(200, content=vector_text(first)))
    with pytest.raises(EmbeddingUnavailable):
        embed_image(A)


def test_a_vector_a_hair_off_length_one_is_stored_at_length_one(
    monkeypatch: pytest.MonkeyPatch, live: None
) -> None:
    """The service's float32 rounding is not an error; the stored vector is exactly unit."""
    answer_with(monkeypatch, httpx.Response(200, content=vector_text("1.005")))
    vector = embed_image(A)
    assert math.isclose(math.sqrt(math.fsum(x * x for x in vector)), 1.0)
    assert vector[0] == pytest.approx(1.0)


# --- the answer is read with a cap, from a real socket -------------------------------------


@pytest.fixture
def local_service(settings: Any) -> Iterator[dict[str, Any]]:
    """A real HTTP server on 127.0.0.1 standing in for the embedding service. Set "answer" to
    (status, headers, body); "asked" collects each request's path and headers."""
    state: dict[str, Any] = {"asked": []}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802 (the name http.server calls)
            state["asked"].append((self.path, dict(self.headers)))
            status, headers, body = state["answer"]
            self.send_response(status)
            for name, value in {**headers, "Content-Length": str(len(body))}.items():
                self.send_header(name, value)
            self.end_headers()
            # The client may stop reading part way: that is the point of some tests.
            with contextlib.suppress(OSError):
                self.wfile.write(body)

        def log_message(self, *args: Any) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = f"http://127.0.0.1:{server.server_address[1]}/embed"
    settings.MODAL_TOKEN = ""
    try:
        yield state
    finally:
        server.shutdown()
        server.server_close()


def peak_memory_of(call: Callable[[], object]) -> int:
    tracemalloc.start()
    try:
        call()
    except EmbeddingUnavailable:
        pass
    finally:
        _, peak = tracemalloc.get_traced_memory()
        tracemalloc.stop()
    return peak


def test_a_good_answer_arrives_over_a_real_socket(local_service: dict[str, Any]) -> None:
    """Passes on #68 too, apart from the header: the streaming read still returns the vector."""
    body = json.dumps({"embedding": unit_vector(3)}).encode()
    local_service["answer"] = (200, {"Content-Type": "application/json"}, body)
    assert embed_image(A) == unit_vector(3)
    ((path, headers),) = local_service["asked"]
    assert path.startswith("/embed?image_url=https%3A%2F%2Fimg.test%2Fa.jpg")
    assert headers.get("Accept-Encoding") == "identity"


def test_a_huge_answer_is_not_read_into_memory(local_service: dict[str, Any]) -> None:
    body = b'{"embedding": [' + b"0.0," * 1_999_999 + b"0.0]}"  # 8 MB
    local_service["answer"] = (200, {"Content-Type": "application/json"}, body)
    with pytest.raises(EmbeddingUnavailable, match="bytes"):
        embed_image(A)
    assert peak_memory_of(lambda: embed_image(A)) < 4_000_000  # #68's client: about 90 MB


def test_a_compressed_answer_is_refused_unopened(local_service: dict[str, Any]) -> None:
    """A few kilobytes of gzip can unpack into gigabytes."""
    body = gzip.compress(b'{"embedding": [' + b"0.0," * 3_999_999 + b"0.0]}")  # 16 MB unpacked
    headers = {"Content-Type": "application/json", "Content-Encoding": "gzip"}
    local_service["answer"] = (200, headers, body)
    with pytest.raises(EmbeddingUnavailable, match="gzip"):
        embed_image(A)
    assert peak_memory_of(lambda: embed_image(A)) < 4_000_000  # #68's client: about 180 MB


# --- the migration does not block the catalog ----------------------------------------------


def test_the_sweep_indexes_are_built_without_blocking_the_catalog() -> None:
    """A plain CREATE INDEX blocked catalog reads and writes for 1.3 s at 200,000 products."""
    from importlib import import_module

    from django.contrib.postgres.operations import AddIndexConcurrently

    column = import_module("shazlo.catalog.migrations.0005_catalogitem_embedding_queued_at")
    indexes = import_module("shazlo.catalog.migrations.0006_embedding_sweep_indexes")
    assert indexes.Migration.atomic is False
    assert len(indexes.Migration.operations) == 3
    assert all(isinstance(op, AddIndexConcurrently) for op in indexes.Migration.operations)
    assert "lock_timeout" in column.Migration.operations[0].sql  # fail fast, not queue everyone


# === after the final review ===============================================================
# --- the token never reaches an error message or a log line --------------------------------

TOKEN = "sk-live-must-not-be-logged"


@pytest.mark.parametrize("token", [TOKEN + " ", TOKEN + "\n", TOKEN + "\r"])
def test_a_token_a_header_cannot_carry_is_not_quoted_in_the_error_or_the_log(
    local_service: dict[str, Any],
    settings: Any,
    caplog: pytest.LogCaptureFixture,
    token: str,
) -> None:
    """The HTTP library refuses such a header and quotes it, token included, in its message."""
    local_service["answer"] = (200, {}, json.dumps({"embedding": unit_vector(3)}).encode())
    settings.MODAL_TOKEN = token
    with pytest.raises(EmbeddingUnavailable) as caught:
        embed_image(A)
    assert TOKEN not in str(caught.value)
    assert caught.value.__cause__ is None and caught.value.__suppress_context__

    item = product()
    assert not embed_product.apply(args=(str(item.pk),)).successful()
    assert TOKEN not in caplog.text


# --- a malformed address or token is retried like an outage --------------------------------


@pytest.mark.parametrize(
    "url", ["https://modal.test:443x/embed", "https://modal.test/emb\x7fed", "https://xn--/embed"]
)
def test_a_malformed_service_address_is_retried_not_held_for_a_day(
    monkeypatch: pytest.MonkeyPatch, settings: Any, url: str
) -> None:
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = url
    settings.MODAL_TOKEN = ""
    with pytest.raises(EmbeddingUnavailable):
        embed_image(A)

    tries: list[str] = []
    real_stream = modal.httpx.stream

    def counting(*args: Any, **kwargs: Any) -> Any:
        tries.append(url)
        return real_stream(*args, **kwargs)

    monkeypatch.setattr(modal.httpx, "stream", counting)
    item = product()
    result = embed_product.apply(args=(str(item.pk),))
    assert (len(tries), type(result.result).__name__) == (9, "EmbeddingUnavailable")


def test_a_token_with_characters_outside_ascii_is_retried_and_not_quoted(settings: Any) -> None:
    settings.USE_MODAL = True
    settings.MODAL_EMBED_URL = "https://127.0.0.1:9/embed"
    settings.MODAL_TOKEN = "sk-live-’quoted’"
    with pytest.raises(EmbeddingUnavailable) as caught:
        embed_image(A)
    assert "quoted" not in str(caught.value)


# --- a product whose new photo never got a vector is tried again ----------------------------


def test_a_product_shown_on_its_old_photo_after_a_failed_job_is_tried_again_after_a_day(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = embedded("stand-in", url=A)
    CatalogItem.objects.filter(pk=item.pk).update(images=[{"url": B, "position": 0}])

    def down(url: str) -> list[float]:
        raise EmbeddingUnavailable("503")

    monkeypatch.setattr("shazlo.catalog.services.embed_image", down)
    embed_product.apply(args=(str(item.pk),))
    item.refresh_from_db()
    assert item.embedding_failed_at is not None and item.feed_eligible is True
    assert found(timezone.now() + timedelta(hours=23)) == set()  # held for a day
    assert found(timezone.now() + timedelta(hours=25)) == {str(item.pk)}


def test_retrying_a_failure_whose_vector_is_current_costs_no_call(service: list[str]) -> None:
    """Passes on #68 too, given the shortcut: the retry only clears the failure."""
    item = embedded("stand-in", url=A)
    CatalogItem.objects.filter(pk=item.pk).update(
        embedding_failed_at=timezone.now() - timedelta(days=2)
    )
    queued: list[str] = []
    embeddings_requeue(queued.append)
    assert queued == [str(item.pk)]
    assert embed_product.apply(args=(str(item.pk),)).successful()
    assert service == []
    item.refresh_from_db()
    assert item.embedding_failed_at is None


def test_a_failed_redo_is_queued_once_although_two_queries_find_it(live: None) -> None:
    item = embedded("stand-in")  # due a redo with the real service on
    CatalogItem.objects.filter(pk=item.pk).update(
        embedding_failed_at=timezone.now() - timedelta(days=2)
    )
    assert [i.pk for i in embedding_candidates(timezone.now(), 100)] == [item.pk]


# --- from the mutation passes: each one guards a change no other test noticed --------------


def test_a_product_back_from_hidden_with_an_old_vector_is_queued_once(live: None) -> None:
    """Out of the feed and with a stand-in vector, it matches more than one of the queries."""
    item = embedded("stand-in")
    CatalogItem.objects.filter(pk=item.pk).update(feed_eligible=False)
    assert [i.pk for i in embedding_candidates(timezone.now(), 100)] == [item.pk]


def test_each_sweep_query_reads_no_more_than_the_limit(live: None) -> None:
    """Without a limit, the query for another model's vectors reads the catalog at a switch."""
    with CaptureQueriesContext(connection) as captured:
        embedding_candidates(timezone.now(), 7)
    assert len(captured.captured_queries) == 3
    assert all(query["sql"].endswith("LIMIT 7") for query in captured.captured_queries)


def test_the_sweep_indexes_stay_partial() -> None:
    """Each holds only the few rows the sweep wants; without the condition it is the catalog."""
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT indexname, indexdef FROM pg_indexes WHERE indexname IN "
            "('catalog_item_needs_embed_idx', 'catalog_item_embed_failed_idx')"
        )
        definitions = dict(cursor.fetchall())
    assert "NOT feed_eligible" in definitions["catalog_item_needs_embed_idx"]
    assert "'approved'" in definitions["catalog_item_needs_embed_idx"]
    assert "IS NOT NULL" in definitions["catalog_item_embed_failed_idx"]


def test_a_number_that_is_not_finite_at_the_end_is_refused_too(
    monkeypatch: pytest.MonkeyPatch, live: None
) -> None:
    """Every number is checked, not only the first."""
    body = '{"embedding": [' + ", ".join(["0.0"] * 511 + ["NaN"]) + "]}"
    answer_with(monkeypatch, httpx.Response(200, content=body.encode()))
    with pytest.raises(EmbeddingUnavailable):
        embed_image(A)


def test_an_answer_nested_too_deep_to_parse_is_unreadable_not_a_crash(
    monkeypatch: pytest.MonkeyPatch, live: None
) -> None:
    answer_with(monkeypatch, httpx.Response(200, content=b"[" * 50_000))  # under the 64 KB cap
    with pytest.raises(EmbeddingUnavailable, match="unreadable"):
        embed_image(A)


def test_a_redirect_is_refused_even_when_its_body_looks_like_an_answer(
    monkeypatch: pytest.MonkeyPatch, live: None
) -> None:
    body = ('{"embedding": [' + ", ".join(map(str, unit_vector(3))) + "]}").encode()
    answer_with(monkeypatch, httpx.Response(302, content=body))
    with pytest.raises(EmbeddingUnavailable, match="302"):
        embed_image(A)


def test_a_long_reported_reason_is_cut_short(monkeypatch: pytest.MonkeyPatch, live: None) -> None:
    """The service's text goes into errors and log lines; it must not fill them."""
    answer_with(monkeypatch, httpx.Response(200, json=[{"error": "x" * 10_000}, 500]))
    with pytest.raises(EmbeddingUnavailable) as caught:
        embed_image(A)
    assert len(str(caught.value)) < 300


def test_a_number_pgvector_cannot_store_is_reported_as_such(
    monkeypatch: pytest.MonkeyPatch, live: None
) -> None:
    answer_with(monkeypatch, httpx.Response(200, content=vector_text("1e39")))
    with pytest.raises(EmbeddingUnavailable, match="cannot be stored"):
        embed_image(A)


def test_inline_does_not_hold_a_product_over_a_passing_database_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    item = product()

    def blip(url: str) -> list[float]:
        raise OperationalError("server closed the connection unexpectedly")

    monkeypatch.setattr("shazlo.catalog.services.embed_image", blip)
    call_command("embed_missing", "--inline", stdout=StringIO(), stderr=StringIO())
    item.refresh_from_db()
    assert item.embedding_failed_at is None


def test_the_sweep_loads_only_the_columns_it_reads() -> None:
    """Not the description and JSON columns of up to 100 rows every five minutes. Reading another
    field in embeddings_requeue means adding it to .only() (or each item costs a query)."""
    product()
    with CaptureQueriesContext(connection) as captured:
        embedding_candidates(timezone.now(), 100)
    table = CatalogItem._meta.db_table
    for query in captured.captured_queries:
        selected = query["sql"].split(" FROM ")[0]
        assert set(re.findall(rf'"{table}"\."(\w+)"', selected)) == {"id", "images", "updated_at"}
