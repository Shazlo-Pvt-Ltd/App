"""The load tests start Core with production's own settings and the app's own queries. They run
only now and then, so what would stop them is checked here."""

import pytest
from graphql import build_schema, parse, validate

from loadtest.harness import APP_DOCUMENTS, document_ids, environment, percentile
from shazlo.api.persisted import load_documents
from shazlo.api.tests.test_persisted_documents import PRODUCTION_RULES, ROOT
from shazlo.core.tests.test_settings import import_production

SCHEMA = build_schema((ROOT / "schema.graphql").read_text("utf-8"))


def test_production_accepts_the_load_tests_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    """A setting production newly requires once broke auth_load.py without anyone noticing."""
    module = import_production(monkeypatch, **environment(1, "shazlo-test"))
    assert module.GRAPHQL_PERSISTED_QUERIES_ONLY is True  # type: ignore[attr-defined]


@pytest.mark.parametrize("operation", sorted(document_ids()))
def test_production_would_run_every_query_of_the_app(operation: str) -> None:
    """Too deep or too many aliases would only show once a release's documents are copied here."""
    text = load_documents(APP_DOCUMENTS.parent)[document_ids()[operation]]
    assert validate(SCHEMA, parse(text), PRODUCTION_RULES) == []


@pytest.mark.parametrize(
    ("values", "fraction", "expected"),
    [([], 0.95, 0.0), ([3.0], 0.95, 3.0), ([float(n) for n in range(100)], 0.95, 95.0)],
)
def test_percentile(values: list[float], fraction: float, expected: float) -> None:
    assert percentile(values, fraction) == expected
