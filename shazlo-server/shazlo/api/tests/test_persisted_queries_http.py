"""Persisted queries over HTTP (B8): in production /graphql runs only documents on the allow-list,
sent by id the way Apollo's PersistedQueryLink sends them; query text is refused before it is
parsed. Development and tests run query text as before."""

import io
import json
import logging
from collections.abc import Iterator
from typing import Any

import pytest
from asgiref.sync import async_to_sync
from django.conf import settings
from django.test import Client, RequestFactory
from django.urls import resolve

from shazlo.api import persisted, views
from shazlo.api.persisted import DOCUMENTS_DIR, document_id
from shazlo.api.schema import MAX_ALIASES
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.users.models import User

pytestmark = pytest.mark.django_db

SERVER_VERSION_ID = "sha256:1493750dc91eec5559d4dce8fef46df52d5d5bdf4aecea3d341fa6ca2f567d61"
UNKNOWN_ID = "sha256:" + "0" * 64
START_SESSION = "mutation { startSession { id } }"

# What makes Apollo Client resend the full query text after a miss. Core never asks for that:
# query text is exactly what production refuses.
APOLLO_RESEND_TRIGGERS = {
    "PersistedQueryNotFound",
    "PersistedQueryNotSupported",
    "PERSISTED_QUERY_NOT_FOUND",
    "PERSISTED_QUERY_NOT_SUPPORTED",
}


class Recorder:
    """Stands in for the OpenTelemetry counter and remembers what was added."""

    def __init__(self) -> None:
        self.added: list[dict[str, str]] = []

    def add(self, amount: int, attributes: dict[str, str]) -> None:
        assert amount == 1
        self.added.append(dict(attributes))


@pytest.fixture
def persisted_only(settings: Any) -> None:
    settings.GRAPHQL_PERSISTED_QUERIES_ONLY = True


@pytest.fixture
def query_text_allowed(settings: Any) -> None:
    settings.GRAPHQL_PERSISTED_QUERIES_ONLY = False


@pytest.fixture
def refusals(monkeypatch: pytest.MonkeyPatch) -> Recorder:
    recorder = Recorder()
    monkeypatch.setattr(views, "REFUSED", recorder)
    return recorder


@pytest.fixture
def refusal_log(
    production_log: io.StringIO, caplog: pytest.LogCaptureFixture
) -> Iterator[io.StringIO]:
    caplog.set_level(logging.INFO, logger="shazlo.api.views")
    yield production_log


def by_id(document: object, **extra: Any) -> dict[str, Any]:
    """The body Apollo's PersistedQueryLink sends: the id, and no query."""
    return {"extensions": {"persistedQuery": {"version": 1, "sha256Hash": document}}, **extra}


def post(body: dict[str, Any], **headers: str) -> Any:
    response = Client().post("/graphql", body, content_type="application/json", headers=headers)
    return response


def refusal(response: Any) -> str:
    """The code of a refusal, which is a GraphQL error with no data, like Core's other errors."""
    assert response.status_code == 200, response.content
    assert response["Content-Type"] == "application/json"
    body = response.json()
    assert body["data"] is None
    [error] = body["errors"]
    code: str = error["extensions"]["code"]
    return code


# --- production: persisted queries only -----------------------------------------------------


@pytest.mark.usefixtures("persisted_only")
def test_a_listed_id_runs_the_stored_document() -> None:
    """Apollo adds `clientLibrary` to the extensions; anything but the id is ignored."""
    body = by_id(SERVER_VERSION_ID)
    body["extensions"]["clientLibrary"] = {"name": "@apollo/client", "version": "4.0.0"}
    response = post(body)
    assert response.status_code == 200
    assert response.json() == {"data": {"serverVersion": settings.APP_VERSION}}


@pytest.mark.usefixtures("persisted_only")
def test_query_text_is_refused() -> None:
    response = post({"query": "query ServerVersion { serverVersion }"})
    assert response.json() == {
        "data": None,
        "errors": [
            {
                "message": "Persisted query required",
                "extensions": {
                    "code": "persisted_query_required",
                    "extra": {"code": "persisted_query_required"},
                },
            }
        ],
    }


@pytest.mark.usefixtures("persisted_only")
def test_query_text_is_refused_before_it_is_parsed() -> None:
    """A syntax error would be reported if the text were parsed: it is not looked at."""
    assert refusal(post({"query": "{ serverVersion"})) == "persisted_query_required"


def test_a_refused_mutation_does_nothing(settings: Any, firebase: FirebaseKit) -> None:
    token = firebase.token()
    settings.GRAPHQL_PERSISTED_QUERIES_ONLY = True
    refused = post({"query": START_SESSION}, Authorization=f"Bearer {token}")
    assert refusal(refused) == "persisted_query_required"
    assert not User.objects.exists()

    settings.GRAPHQL_PERSISTED_QUERIES_ONLY = False  # the same request, where text is allowed
    allowed = post({"query": START_SESSION}, Authorization=f"Bearer {token}")
    assert allowed.json()["data"]["startSession"]["id"]
    assert User.objects.count() == 1


@pytest.mark.usefixtures("persisted_only")
def test_an_id_sent_with_query_text_is_refused() -> None:
    response = post(by_id(SERVER_VERSION_ID, query="{ __typename }"))
    assert refusal(response) == "persisted_query_required"


@pytest.mark.usefixtures("persisted_only")
@pytest.mark.parametrize(
    "body",
    [{}, {"extensions": {}}, {"documentId": SERVER_VERSION_ID}, {"variables": {"a": 1}}],
    ids=["empty", "no id in extensions", "documentId is not read", "variables only"],
)
def test_a_request_with_neither_text_nor_id_is_refused_as_json(body: dict[str, Any]) -> None:
    """Not the text/plain 400 Strawberry gives a request with no query, so the app reads one
    shape for every refusal."""
    assert refusal(post(body)) == "persisted_query_required"


@pytest.mark.usefixtures("persisted_only")
def test_an_unknown_id_is_not_found() -> None:
    assert refusal(post(by_id(UNKNOWN_ID))) == "persisted_query_not_found"


@pytest.mark.usefixtures("persisted_only")
@pytest.mark.parametrize(
    "extensions",
    [
        {"persistedQuery": {"version": 2, "sha256Hash": SERVER_VERSION_ID}},
        {"persistedQuery": SERVER_VERSION_ID},
        {"persistedQuery": {"version": 1, "sha256Hash": [SERVER_VERSION_ID]}},
        {"persistedQuery": {"version": 1, "sha256Hash": SERVER_VERSION_ID.removeprefix("sha256:")}},
    ],
    ids=["version 2", "not an object", "a list id", "bare hex"],
)
def test_a_malformed_id_is_not_found(extensions: dict[str, Any]) -> None:
    """A list id cannot be looked up at all: without the check it would be a 500."""
    assert refusal(post({"extensions": extensions})) == "persisted_query_not_found"


@pytest.mark.usefixtures("persisted_only")
def test_a_refusal_never_asks_apollo_to_resend_the_query_text() -> None:
    for response in (post(by_id(UNKNOWN_ID)), post({"query": "{ serverVersion }"})):
        [error] = response.json()["errors"]
        assert error["message"] not in APOLLO_RESEND_TRIGGERS
        assert error["extensions"]["code"] not in APOLLO_RESEND_TRIGGERS


@pytest.mark.usefixtures("persisted_only")
def test_variables_and_the_operation_name_reach_the_stored_document(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    text = "query ServerVersionIf($show: Boolean!) { serverVersion @include(if: $show) }"
    monkeypatch.setattr(persisted, "DOCUMENTS", {document_id(text): text})

    shown = post(
        by_id(document_id(text), variables={"show": True}, operationName="ServerVersionIf")
    )
    assert shown.json() == {"data": {"serverVersion": settings.APP_VERSION}}
    hidden = post(by_id(document_id(text), variables={"show": False}))
    assert hidden.json() == {"data": {}}
    other = post(by_id(document_id(text), variables={"show": True}, operationName="Other"))
    assert other.status_code == 400  # as for any document without that operation


@pytest.mark.usefixtures("persisted_only")
def test_a_stored_document_is_still_checked_against_the_limits(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Being on the list does not exempt a document from the depth and alias limits."""
    fields = " ".join(f"a{n}: serverVersion" for n in range(MAX_ALIASES + 1))
    text = f"query TooMany {{ {fields} }}"
    monkeypatch.setattr(persisted, "DOCUMENTS", {document_id(text): text})
    body = post(by_id(document_id(text))).json()
    assert body["data"] is None
    [error] = body["errors"]
    assert "aliases" in error["message"]


@pytest.mark.usefixtures("persisted_only")
def test_a_refusal_is_counted_and_logged_without_the_query_text(
    refusals: Recorder, refusal_log: io.StringIO
) -> None:
    secret = "query Secret { serverVersion }"
    post({"query": secret, "operationName": "Secret", "variables": {"phone": "+919800000000"}})
    post(by_id(UNKNOWN_ID, operationName="A" * 5000))

    assert refusals.added == [
        {"code": "persisted_query_required"},
        {"code": "persisted_query_not_found"},
    ]
    lines = [json.loads(line) for line in refusal_log.getvalue().splitlines()]
    lines = [line for line in lines if line.get("logger") == "shazlo.api.views"]
    assert [line["event"] for line in lines] == ["graphql request refused"] * 2
    assert [line["code"] for line in lines] == [
        "persisted_query_required",
        "persisted_query_not_found",
    ]
    assert lines[0]["operation"] == "Secret"
    assert lines[1]["operation"] == "A" * views.MAX_LOGGED_OPERATION_NAME
    assert lines[1]["document_id"] == UNKNOWN_ID
    assert "Secret {" not in refusal_log.getvalue()
    assert "9800000000" not in refusal_log.getvalue()


@pytest.mark.usefixtures("persisted_only")
@pytest.mark.parametrize(
    "document",
    ["x" * 5000, UNKNOWN_ID + "x" * 5000, "sha256:" + "0" * 5000],
    ids=["not an id", "an id followed by more", "too long"],
)
def test_an_id_that_is_not_well_formed_is_not_logged(
    refusal_log: io.StringIO, document: str
) -> None:
    """The client chooses it, so only something exactly shaped like an id is written."""
    post({"extensions": {"persistedQuery": {"version": 1, "sha256Hash": document}}})
    lines = [json.loads(line) for line in refusal_log.getvalue().splitlines()]
    [line] = [line for line in lines if line.get("logger") == "shazlo.api.views"]
    assert line["code"] == "persisted_query_not_found"
    assert line.get("document_id") is None
    assert document[-100:] not in refusal_log.getvalue()


@pytest.mark.usefixtures("persisted_only")
@pytest.mark.parametrize("accept", ["text/event-stream", 'multipart/mixed;subscriptionSpec="1.0"'])
def test_query_text_asking_for_a_stream_is_still_refused(accept: str) -> None:
    """A streamed response would skip the check (Strawberry's SSE and multipart transports run
    the text themselves), so no stream transport may be switched on."""
    response = post({"query": "{ serverVersion }"}, Accept=accept)
    assert refusal(response) == "persisted_query_required"


# --- development and tests: query text still runs -------------------------------------------


@pytest.mark.usefixtures("query_text_allowed")
def test_query_text_runs_when_the_switch_is_off() -> None:
    response = post({"query": "{ serverVersion }"})
    assert response.json() == {"data": {"serverVersion": settings.APP_VERSION}}


@pytest.mark.usefixtures("query_text_allowed")
def test_a_listed_id_also_runs_when_the_switch_is_off() -> None:
    response = post(by_id(SERVER_VERSION_ID))
    assert response.json() == {"data": {"serverVersion": settings.APP_VERSION}}


@pytest.mark.usefixtures("query_text_allowed")
def test_an_unknown_id_is_not_found_when_the_switch_is_off() -> None:
    assert refusal(post(by_id(UNKNOWN_ID))) == "persisted_query_not_found"


@pytest.mark.usefixtures("query_text_allowed")
def test_a_request_with_neither_text_nor_id_is_strawberrys_400_when_the_switch_is_off() -> None:
    response = post({})
    assert response.status_code == 400
    assert response.content == b"No GraphQL query found in the request"


# --- GET ------------------------------------------------------------------------------------


@pytest.mark.usefixtures("query_text_allowed")
def test_a_query_sent_by_get_is_refused_when_query_text_is_allowed() -> None:
    response = Client().get("/graphql", {"query": "{ serverVersion }"})
    assert response.status_code == 400
    assert b"queries are not allowed when using GET" in response.content


@pytest.mark.usefixtures("persisted_only")
def test_a_query_sent_by_get_is_refused_in_production() -> None:
    response = Client().get("/graphql", {"query": "{ serverVersion }"})
    assert refusal(response) == "persisted_query_required"


@pytest.mark.usefixtures("persisted_only")
def test_a_listed_id_sent_by_get_is_refused() -> None:
    """GET would let a query be cached or logged by a proxy along the way, with its variables."""
    extensions = json.dumps(by_id(SERVER_VERSION_ID)["extensions"])
    response = Client().get("/graphql", {"extensions": extensions})
    assert response.status_code == 400
    assert b"queries are not allowed when using GET" in response.content


@pytest.mark.usefixtures("persisted_only")
@pytest.mark.parametrize("accept", ["*/*", "text/html"])
def test_a_listed_id_sent_by_get_from_a_browser_or_curl_is_not_found(accept: str) -> None:
    """A GET with no `query` that accepts HTML is a request for the IDE, which is off outside
    development: nothing runs."""
    extensions = json.dumps(by_id(SERVER_VERSION_ID)["extensions"])
    response = Client().get("/graphql", {"extensions": extensions}, headers={"Accept": accept})
    assert response.status_code == 404
    assert response.content == b"Not Found"


def test_graphiql_is_still_served_when_the_ide_is_on(rf: RequestFactory) -> None:
    """Local development turns the IDE on (DEBUG). It sends its operations by POST, so turning
    GET queries off leaves it working."""
    route = resolve("/graphql").func
    view = route.view_class.as_view(**{**route.view_initkwargs, "graphql_ide": "graphiql"})  # type: ignore[attr-defined]
    response = async_to_sync(view)(rf.get("/graphql", HTTP_ACCEPT="text/html"))
    assert response.status_code == 200
    assert b"graphiql" in response.content.lower()


@pytest.mark.usefixtures("persisted_only")
@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer not-a-token"}])
def test_an_old_app_can_always_learn_that_it_must_update(
    settings: Any, headers: dict[str, str]
) -> None:
    """forced-update.json is permanent (ADR 0011): every app version sends this id at launch,
    without signing in."""
    settings.MIN_APP_VERSION = "9.0.0"
    permanent = json.loads((DOCUMENTS_DIR / "forced-update.json").read_text())
    [document] = [key for key, text in permanent.items() if text.startswith("query MinAppVersion ")]
    body = post(by_id(document), **headers).json()
    assert body["data"]["publicConfig"]["minAppVersion"] == "9.0.0"
