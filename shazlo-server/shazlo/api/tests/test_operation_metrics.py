"""graphql.operation.duration: every operation is timed and labelled with how it ended. The error
rate, checkout failures and the feed's speed on the dashboard all come from it."""

import json
from typing import Any

import pytest
from django.test import Client

from shazlo.api import extensions

pytestmark = pytest.mark.django_db


class Recorder:
    def __init__(self) -> None:
        self.calls: list[tuple[float, dict[str, str]]] = []

    def record(self, amount: float, attributes: dict[str, str]) -> None:
        self.calls.append((amount, attributes))

    @property
    def labels(self) -> list[tuple[str, str]]:
        return [(a["operation"], a["outcome"]) for _, a in self.calls]


@pytest.fixture
def timed(monkeypatch: pytest.MonkeyPatch) -> Recorder:
    recorder = Recorder()
    monkeypatch.setattr(extensions, "OPERATIONS", recorder)
    return recorder


def post(query: str, **extra: Any) -> dict[str, Any]:
    response = Client().post(
        "/graphql", json.dumps({"query": query, **extra}), content_type="application/json"
    )
    return dict(response.json()) if response.status_code == 200 else {}


def test_an_operation_that_works(timed: Recorder) -> None:
    post("query ServerVersion { serverVersion }")
    assert timed.labels == [("ServerVersion", "ok")]
    assert 0 < timed.calls[0][0] < 10  # seconds


def test_a_refusal_carries_its_error_code(timed: Recorder) -> None:
    post("query Me { me { id } }")
    assert timed.labels == [("Me", "unauthenticated")]


def test_a_bug_is_an_internal_error_even_though_the_answer_hides_it(
    timed: Recorder, settings: Any
) -> None:
    del settings.APP_VERSION  # the resolver now fails with an AttributeError
    body = post("query ServerVersion { serverVersion }")
    assert body["errors"][0]["message"] == "Unexpected error"
    assert timed.labels == [("ServerVersion", "internal_error")]


def test_a_query_graphql_itself_refuses(timed: Recorder) -> None:
    post("query Q { noSuchField }")
    post("query Q { ")
    assert timed.labels == [("Q", "invalid_query"), ("unknown", "invalid_query")]


def test_a_client_cannot_make_up_label_values(timed: Recorder) -> None:
    """Each new value is a new time series for ever."""
    post("query Real { serverVersion }", operationName="made-up-by-the-client")
    post("{ serverVersion }")
    assert {operation for operation, _ in timed.labels} <= {"unknown"}
