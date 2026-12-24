"""The evaluation harness itself: it must leave nothing behind and show that learning works."""

from typing import Any

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from shazlo.catalog.models import CatalogItem
from shazlo.feed import benchmark
from shazlo.feed.models import SwipeEvent, UserTasteCluster
from shazlo.users.models import User

pytestmark = pytest.mark.django_db


def small_run(**changes: int) -> benchmark.Report:
    settings = {
        "catalog_size": 240,
        "categories": 4,
        "users": 6,
        "rounds": 4,
        "feed_calls": 6,
        "seed": 7,
    } | changes
    return benchmark.run(**settings)


def test_percentile_uses_the_nearest_rank() -> None:
    values = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0]
    assert benchmark.percentile(values, 50) == 5.0
    assert benchmark.percentile(values, 95) == 10.0
    assert benchmark.percentile(values, 100) == 10.0
    assert benchmark.percentile([4.0], 99) == 4.0
    assert benchmark.percentile([], 50) == 0.0


def test_latency_is_reported_in_milliseconds() -> None:
    row = benchmark.latency([0.001, 0.002, 0.003, 0.004])
    assert (row.count, row.p50_ms, row.p99_ms) == (4, 2.0, 4.0)


def test_learning_lifts_the_hit_rate_well_above_chance() -> None:
    report = small_run()
    cold, *later = report.hit_rate_by_round
    assert cold < report.random_baseline + 0.2  # round 0 knows nothing
    assert max(later) > 0.6  # then the 7 + 3 mix puts the preferred category up front
    assert later[-1] > cold + 0.3


@pytest.mark.parametrize("seed", [3, 11])
def test_learning_does_not_depend_on_a_lucky_seed(seed: int) -> None:
    # Not an exact-repeat check: the cold-start sample uses the database's random(), which
    # the seed does not control. The lift must hold whichever catalog and shoppers come up.
    cold, *later = small_run(seed=seed).hit_rate_by_round
    assert later[-1] > cold + 0.3


def test_every_timing_has_samples() -> None:
    report = small_run()
    for row in (report.feed_cold, report.feed_warm, report.swipe, report.catalog_mean):
        assert row.count > 0
        assert 0 < row.p50_ms <= row.p95_ms <= row.p99_ms


def test_nothing_is_left_in_the_database() -> None:
    small_run()
    assert CatalogItem.objects.count() == 0
    assert SwipeEvent.objects.count() == 0
    assert UserTasteCluster.objects.count() == 0
    assert User.objects.count() == 0


def test_the_command_prints_a_table(capsys: pytest.CaptureFixture[str], settings: object) -> None:
    settings.DEBUG = True  # type: ignore[attr-defined]
    call_command(
        "feed_benchmark",
        catalog_size=120,
        categories=3,
        users=3,
        rounds=2,
        feed_calls=3,
    )
    out = capsys.readouterr().out
    assert "hit rate by round" in out
    assert "feed (taste)" in out
    assert "p95 ms" in out


def test_the_command_refuses_to_run_with_debug_off(settings: object) -> None:
    settings.DEBUG = False  # type: ignore[attr-defined]
    with pytest.raises(CommandError, match="DEBUG"):
        call_command("feed_benchmark", catalog_size=60, users=1, rounds=1, feed_calls=1)
    assert CatalogItem.objects.count() == 0


def test_the_command_refuses_when_the_feed_would_hide_its_catalog(settings: Any) -> None:
    """Its products are scraped ones: with those hidden it would time an empty feed."""
    settings.DEBUG = True
    settings.SHOW_SCRAPED_PRODUCTS = False
    with pytest.raises(CommandError, match="SHOW_SCRAPED_PRODUCTS"):
        call_command("feed_benchmark", "--catalog-size", "10")
