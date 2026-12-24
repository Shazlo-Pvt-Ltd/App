"""The catalog's average embedding is a scan of the whole table, needed for every feed and swipe.
Each process remembers it for a minute."""

import pytest
from pytest_django import DjangoAssertNumQueries

from shazlo.catalog.models import EMBEDDING_DIMENSIONS
from shazlo.catalog.tests.factories import ProductEmbeddingFactory
from shazlo.feed import selectors
from shazlo.feed.selectors import catalog_mean_embedding

pytestmark = pytest.mark.django_db


def product(value: float) -> None:
    ProductEmbeddingFactory.create(embedding=[value] + [0.0] * (EMBEDDING_DIMENSIONS - 1))


def first(mean: tuple[float, ...] | None) -> float:
    assert mean is not None
    return mean[0]


def test_it_is_read_once_a_minute(
    django_assert_num_queries: DjangoAssertNumQueries, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = 1000.0
    monkeypatch.setattr(selectors.time, "monotonic", lambda: now)
    product(1.0)
    assert first(catalog_mean_embedding()) == 1.0
    product(0.0)
    now += 59
    with django_assert_num_queries(0):
        assert first(catalog_mean_embedding()) == 1.0
    now += 2
    assert first(catalog_mean_embedding()) == 0.5


def test_an_empty_catalog_is_not_remembered() -> None:
    """Or the first products of a new catalog would teach nothing for a minute."""
    assert catalog_mean_embedding() is None
    product(1.0)
    assert first(catalog_mean_embedding()) == 1.0
