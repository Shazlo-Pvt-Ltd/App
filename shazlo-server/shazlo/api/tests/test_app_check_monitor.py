"""App Check in monitor mode (B7a): every operation's token is checked, counted and, when it is
not valid, logged, and nothing is ever refused because of it."""

import asyncio
import io
import json
import logging
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from django.test import Client

from shazlo.auth import app_check
from shazlo.auth.app_check import AppCheckVerifier, JwksKeySource, get_app_check_verifier
from shazlo.auth.firebase import FetchedKeys, KeyCache, KeySourceError
from shazlo.auth.tests import app_check_support as support
from shazlo.auth.tests.firebase_support import (
    Background,
    FakeClock,
    FakeKeySource,
    FirebaseKit,
    public_key,
)

pytestmark = pytest.mark.django_db

START_SESSION = "mutation { startSession { id } }"
SERVER_VERSION = "query Version { serverVersion }"


class Recorder:
    """Stands in for the OpenTelemetry counter and remembers what was added."""

    def __init__(self) -> None:
        self.added: list[dict[str, str]] = []

    def add(self, amount: int, attributes: dict[str, str]) -> None:
        assert amount == 1
        self.added.append(dict(attributes))


@pytest.fixture
def counted(monkeypatch: pytest.MonkeyPatch) -> Recorder:
    recorder = Recorder()
    monkeypatch.setattr(app_check, "REQUESTS", recorder)
    return recorder


@pytest.fixture
def keys_published(settings: Any, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Core knows our project number and Google's App Check keys are the test keys."""
    settings.FIREBASE_PROJECT_NUMBER = support.PROJECT_NUMBER
    get_app_check_verifier.cache_clear()
    monkeypatch.setattr(
        JwksKeySource,
        "fetch",
        lambda self: FetchedKeys({"app-check-kid-1": public_key()}, 3600),
    )
    yield
    get_app_check_verifier.cache_clear()


@pytest.fixture
def app_check_log(
    production_log: io.StringIO, caplog: pytest.LogCaptureFixture
) -> Iterator[io.StringIO]:
    """The monitor's lines as production writes them (JSON), at the level production logs."""
    caplog.set_level(logging.INFO, logger="shazlo.auth.app_check")
    yield production_log


def lines_from_app_check(log: io.StringIO) -> list[dict[str, Any]]:
    lines = [json.loads(line) for line in log.getvalue().splitlines()]
    return [line for line in lines if line.get("logger") == "shazlo.auth.app_check"]


def send(query: str, *, app_check_token: str | None = None, token: str | None = None) -> Any:
    headers = {}
    if app_check_token is not None:
        headers["X-Firebase-AppCheck"] = app_check_token
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    response = Client().post(
        "/graphql", {"query": query}, content_type="application/json", headers=headers
    )
    assert response.status_code == 200, response.content
    return response.json()


@pytest.mark.usefixtures("keys_published")
def test_a_genuine_app_is_counted_as_valid(counted: Recorder, firebase: FirebaseKit) -> None:
    body = send(START_SESSION, app_check_token=support.mint(), token=firebase.token())
    assert "errors" not in body
    assert counted.added == [{"outcome": "valid", "operation_type": "mutation"}]


@pytest.mark.usefixtures("keys_published")
def test_a_missing_token_is_counted_logged_and_still_served(
    counted: Recorder, firebase: FirebaseKit, app_check_log: io.StringIO
) -> None:
    body = send(START_SESSION, token=firebase.token())
    assert body["data"]["startSession"]["id"]
    assert counted.added == [{"outcome": "missing", "operation_type": "mutation"}]
    [line] = lines_from_app_check(app_check_log)
    assert line["event"] == "App Check token not valid"
    assert line["level"] == "info"
    assert line["outcome"] == "missing"
    assert line["operation_type"] == "mutation"
    assert line["operation"] == "anonymous"


@pytest.mark.usefixtures("keys_published")
@pytest.mark.parametrize(
    ("make_token", "outcome"),
    [
        (lambda: "garbage", "invalid"),
        (lambda: support.mint(key_name="attacker"), "invalid"),
        (lambda: support.mint(project_number="999999999999"), "invalid"),
        (
            lambda: support.mint(issued_at=datetime.now(UTC) - timedelta(hours=2)),
            "expired",
        ),
        (
            lambda: support.mint(
                project_number="999999999999", issued_at=datetime.now(UTC) - timedelta(hours=2)
            ),
            "invalid",
        ),
    ],
)
def test_a_bad_token_is_counted_by_kind_and_still_served(
    counted: Recorder, firebase: FirebaseKit, make_token: Any, outcome: str
) -> None:
    body = send(START_SESSION, app_check_token=make_token(), token=firebase.token())
    assert body["data"]["startSession"]["id"]
    assert counted.added == [{"outcome": outcome, "operation_type": "mutation"}]


@pytest.mark.usefixtures("keys_published")
def test_the_token_itself_is_never_logged(
    counted: Recorder, app_check_log: io.StringIO, caplog: pytest.LogCaptureFixture
) -> None:
    token = support.mint(key_name="attacker")
    caplog.set_level(logging.DEBUG)
    send(SERVER_VERSION, app_check_token=token)
    assert counted.added == [{"outcome": "invalid", "operation_type": "query"}]
    assert lines_from_app_check(app_check_log)
    assert token not in app_check_log.getvalue()
    for record in caplog.records:
        assert token not in str(vars(record))


@pytest.mark.usefixtures("keys_published")
def test_a_query_is_counted_as_a_query_and_names_its_operation_in_the_log(
    counted: Recorder, app_check_log: io.StringIO
) -> None:
    body = send(SERVER_VERSION)
    assert body["data"]["serverVersion"]
    assert counted.added == [{"outcome": "missing", "operation_type": "query"}]
    [line] = lines_from_app_check(app_check_log)
    assert line["operation_type"] == "query"
    assert line["operation"] == "Version"


@pytest.mark.usefixtures("keys_published")
def test_a_very_long_operation_name_is_cut_short_in_the_log(
    counted: Recorder, app_check_log: io.StringIO
) -> None:
    """The client chooses the name, so it must not choose how much we write."""
    name = "A" * 5000
    send(f"query {name} {{ serverVersion }}")
    [line] = lines_from_app_check(app_check_log)
    assert line["operation"] == "A" * app_check.MAX_LOGGED_OPERATION_NAME


@pytest.mark.usefixtures("keys_published")
def test_a_valid_token_is_not_logged(counted: Recorder, app_check_log: io.StringIO) -> None:
    send(SERVER_VERSION, app_check_token=support.mint())
    assert counted.added == [{"outcome": "valid", "operation_type": "query"}]
    assert lines_from_app_check(app_check_log) == []


@pytest.mark.usefixtures("keys_published")
def test_when_google_cannot_be_reached_it_is_counted_as_unavailable_and_still_served(
    counted: Recorder, monkeypatch: pytest.MonkeyPatch
) -> None:
    def outage(self: JwksKeySource) -> FetchedKeys:
        raise KeySourceError("down")

    monkeypatch.setattr(JwksKeySource, "fetch", outage)
    body = send(SERVER_VERSION, app_check_token=support.mint())
    assert body["data"]["serverVersion"]
    assert counted.added == [{"outcome": "unavailable", "operation_type": "query"}]


@pytest.mark.usefixtures("keys_published")
def test_a_failure_inside_the_check_is_counted_logged_and_the_operation_still_served(
    counted: Recorder, app_check_log: io.StringIO, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The monitor watches every operation: a bug in it must not become an outage of the API."""

    def broken(token: str) -> app_check.Outcome:
        raise RuntimeError("a bug in the check")

    monkeypatch.setattr(app_check, "_outcome", broken)
    body = send(SERVER_VERSION, app_check_token=support.mint())
    assert body["data"]["serverVersion"]
    assert "errors" not in body
    assert counted.added == [{"outcome": "error", "operation_type": "query"}]
    [line] = [line for line in lines_from_app_check(app_check_log) if line["level"] == "error"]
    assert line["exception"][0]["exc_value"] == "a bug in the check"


@pytest.mark.usefixtures("keys_published")
def test_the_check_runs_off_the_event_loop_and_only_for_a_token(
    counted: Recorder, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A first key fetch can take seconds: on the event loop it would stall every other request
    this process is serving. Without a token there is nothing to check, so no thread is used."""
    on_loop: list[bool] = []
    real = app_check._outcome

    def watched(token: str) -> app_check.Outcome:
        try:
            asyncio.get_running_loop()
            on_loop.append(True)
        except RuntimeError:
            on_loop.append(False)
        return real(token)

    monkeypatch.setattr(app_check, "_outcome", watched)
    send(SERVER_VERSION, app_check_token=support.mint())
    send(SERVER_VERSION)
    assert on_loop == [False]
    assert [added["outcome"] for added in counted.added] == ["valid", "missing"]


def test_a_request_never_waits_for_google_once_keys_are_in_memory(
    settings: Any, counted: Recorder, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Expired keys would otherwise be fetched before answering: up to a few seconds added to
    an operation the monitor must not affect. The refresh runs behind the request instead."""
    settings.FIREBASE_PROJECT_NUMBER = support.PROJECT_NUMBER
    source = FakeKeySource({"app-check-kid-1": public_key()}, max_age=3600)
    clock, background = FakeClock(), Background()
    shared = AppCheckVerifier(
        KeyCache(source, clock=clock, spawn=background), project_number=support.PROJECT_NUMBER
    )
    monkeypatch.setattr(app_check, "get_app_check_verifier", lambda: shared)
    send(SERVER_VERSION, app_check_token=support.mint())  # the process's first fetch
    clock.advance(3600 + 1)  # the keys have expired
    send(SERVER_VERSION, app_check_token=support.mint())
    assert source.calls == 1
    assert len(background.pending) == 1
    assert [added["outcome"] for added in counted.added] == ["valid", "valid"]


def test_without_a_project_number_nothing_is_checked(settings: Any, counted: Recorder) -> None:
    settings.FIREBASE_PROJECT_NUMBER = ""
    body = send(SERVER_VERSION, app_check_token="garbage")
    assert body["data"]["serverVersion"]
    assert counted.added == []


@pytest.mark.usefixtures("keys_published")
def test_a_request_graphql_refuses_is_not_counted(counted: Recorder) -> None:
    response = Client().post(
        "/graphql", {"query": "{ noSuchField }"}, content_type="application/json"
    )
    assert response.status_code in (200, 400)
    assert counted.added == []
