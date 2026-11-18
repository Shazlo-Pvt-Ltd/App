"""manage.py embed_missing: the same sweep, run by hand."""

from datetime import timedelta
from io import StringIO
from typing import Any

import pytest
from django.core.management import call_command
from django.utils import timezone

from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.integrations.modal import EmbeddingRejected, EmbeddingUnavailable

pytestmark = pytest.mark.django_db


def waiting_product(url: str = "https://img.test/a.jpg") -> CatalogItem:
    item = CatalogItemFactory.create(images=[{"url": url, "position": 0}])
    CatalogItem.objects.filter(pk=item.pk).update(updated_at=timezone.now() - timedelta(hours=1))
    return item


def run(*args: str) -> tuple[str, str]:
    out, err = StringIO(), StringIO()
    call_command("embed_missing", *args, stdout=out, stderr=err)
    return out.getvalue(), err.getvalue()


def test_a_dry_run_counts_and_changes_nothing() -> None:
    item = waiting_product()
    out, _ = run("--dry-run")
    assert "1 product(s) waiting" in out
    item.refresh_from_db()
    assert item.feed_eligible is False


def test_it_says_which_model_it_is_making_vectors_with(settings: Any) -> None:
    settings.USE_MODAL = False
    assert "stand-in" in run("--dry-run")[0]
    settings.USE_MODAL = True
    assert "clip-v1" in run("--dry-run")[0]


def test_without_inline_it_queues_the_jobs() -> None:
    item = waiting_product()
    out, _ = run()  # eager in tests: the queued job runs at once
    assert "1 product(s) queued" in out
    item.refresh_from_db()
    assert item.feed_eligible is True


def test_inline_embeds_in_this_process() -> None:
    item = waiting_product()
    out, _ = run("--inline")
    assert "1 product(s) embedded, 0 failed" in out
    item.refresh_from_db()
    assert item.feed_eligible is True


def test_the_limit_is_respected() -> None:
    waiting_product("https://img.test/1.jpg")
    waiting_product("https://img.test/2.jpg")
    out, _ = run("--inline", "--limit", "1")
    assert "1 product(s) embedded" in out
    assert CatalogItem.objects.filter(feed_eligible=True).count() == 1


def test_one_bad_photo_is_reported_and_does_not_stop_the_rest(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bad = waiting_product("https://img.test/bad.jpg")
    down = waiting_product("https://img.test/down.jpg")
    good = waiting_product("https://img.test/good.jpg")

    def service(url: str) -> list[float]:
        if "bad" in url:
            raise EmbeddingRejected("not an image")
        if "down" in url:
            raise EmbeddingUnavailable("503")
        return [1.0] + [0.0] * 511

    monkeypatch.setattr("shazlo.catalog.services.embed_image", service)
    out, err = run("--inline")
    assert "1 product(s) embedded, 2 failed" in out
    assert f"{bad.pk}: rejected" in err and f"{down.pk}: service unavailable" in err
    for item in (bad, down, good):
        item.refresh_from_db()
    assert good.feed_eligible is True
    assert bad.embedding_failed_at is not None  # a photo that can never work is noted...
    assert down.embedding_failed_at is None  # ...an outage is not held against the product
