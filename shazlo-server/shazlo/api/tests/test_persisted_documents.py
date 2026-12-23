"""The persisted-query allow-list (B8): the documents Core will run, and the rules that pick one.

Every committed document must be stored under the hash of its text and must still be valid
against today's schema and production's limits, so a schema change that would break a shipped
app fails here, before it is deployed.
"""

import json
from pathlib import Path
from typing import Any

import pytest
from django.core.exceptions import ImproperlyConfigured
from graphql import OperationDefinitionNode, build_schema, parse, specified_rules, validate
from graphql.validation import NoSchemaIntrospectionCustomRule
from strawberry.extensions import MaxAliasesLimiter, QueryDepthLimiter

from shazlo.api import persisted
from shazlo.api.persisted import (
    DOCUMENTS,
    DOCUMENTS_DIR,
    document_id,
    load_documents,
    query_to_run,
)
from shazlo.api.schema import MAX_ALIASES, MAX_QUERY_DEPTH
from shazlo.core.exceptions import ApplicationError

ROOT = Path(__file__).resolve().parents[3]  # shazlo-server
SCHEMA = build_schema((ROOT / "schema.graphql").read_text("utf-8"))
PRODUCTION_RULES = [
    *specified_rules,
    *QueryDepthLimiter(max_depth=MAX_QUERY_DEPTH).validation_rules,
    *MaxAliasesLimiter(max_alias_count=MAX_ALIASES).validation_rules,
    NoSchemaIntrospectionCustomRule,
]

SERVER_VERSION = "query ServerVersion { serverVersion }"
SERVER_VERSION_ID = "sha256:1493750dc91eec5559d4dce8fef46df52d5d5bdf4aecea3d341fa6ca2f567d61"

COMMITTED = [
    pytest.param(text, id=f"{path.name}:{key[:15]}")
    for path in sorted(DOCUMENTS_DIR.glob("*.json"))
    for key, text in json.loads(path.read_text("utf-8")).items()
]


def persisted_query(document: object, version: object = 1) -> dict[str, Any]:
    """The `extensions` Apollo's PersistedQueryLink sends."""
    return {"persistedQuery": {"version": version, "sha256Hash": document}}


def write(folder: Path, name: str, content: str) -> Path:
    folder.mkdir(exist_ok=True)
    path = folder / name
    path.write_text(content, encoding="utf-8")
    return path


# --- the committed documents ---------------------------------------------------------------


def test_the_id_of_a_document_is_the_sha256_of_its_text() -> None:
    """The same id codegen's client preset writes into the app's persisted-documents.json."""
    assert document_id(SERVER_VERSION) == SERVER_VERSION_ID


def test_the_smoke_test_document_is_allowed() -> None:
    assert DOCUMENTS[SERVER_VERSION_ID] == SERVER_VERSION


def test_every_allowed_document_is_stored_under_the_sha256_of_its_text() -> None:
    assert DOCUMENTS
    for key, text in DOCUMENTS.items():
        assert key == document_id(text)


@pytest.mark.parametrize("text", COMMITTED)
def test_every_allowed_document_is_valid_against_the_schema_and_production_limits(
    text: str,
) -> None:
    """A schema change that removes or renames something a shipped app still asks for fails
    here. So does a document production would refuse (too deep, too many aliases, introspection),
    which would otherwise only fail on a customer's phone."""
    assert validate(SCHEMA, parse(text), PRODUCTION_RULES) == []


@pytest.mark.parametrize("text", COMMITTED)
def test_every_allowed_document_holds_exactly_one_named_query_or_mutation(text: str) -> None:
    operations = [
        node for node in parse(text).definitions if isinstance(node, OperationDefinitionNode)
    ]
    assert len(operations) == 1
    [operation] = operations
    assert operation.name is not None
    assert operation.operation.value in ("query", "mutation")


# --- loading a folder ----------------------------------------------------------------------


def test_every_file_in_the_folder_is_loaded(tmp_path: Path) -> None:
    other = "query Me { me { id } }"
    write(tmp_path, "core.json", json.dumps({SERVER_VERSION_ID: SERVER_VERSION}))
    write(tmp_path, "app-4.0.0-build1.json", json.dumps({document_id(other): other}))
    assert load_documents(tmp_path) == {
        SERVER_VERSION_ID: SERVER_VERSION,
        document_id(other): other,
    }


def test_a_file_whose_id_is_not_the_hash_of_its_text_stops_the_load(tmp_path: Path) -> None:
    """Otherwise an edited document would run under the id of the one the app was built with."""
    write(
        tmp_path, "core.json", json.dumps({SERVER_VERSION_ID: "query ServerVersion { me { id } }"})
    )
    with pytest.raises(ImproperlyConfigured, match="core.json"):
        load_documents(tmp_path)


@pytest.mark.parametrize(
    "key",
    [
        SERVER_VERSION_ID.removeprefix("sha256:"),  # bare hex
        "sha256:" + SERVER_VERSION_ID.removeprefix("sha256:").upper(),
        SERVER_VERSION_ID[:-1],  # one character short
        SERVER_VERSION_ID.replace("sha256:", "sha1:"),
    ],
    ids=["bare hex", "upper case", "wrong length", "sha1"],
)
def test_an_id_in_the_wrong_format_stops_the_load(tmp_path: Path, key: str) -> None:
    write(tmp_path, "core.json", json.dumps({key: SERVER_VERSION}))
    with pytest.raises(ImproperlyConfigured, match="core.json"):
        load_documents(tmp_path)


@pytest.mark.parametrize(
    "content",
    ["not json", "[]", '"text"', json.dumps({SERVER_VERSION_ID: 1}), json.dumps({"1": None})],
    ids=["not json", "a list", "a string", "a number for text", "null for text"],
)
def test_a_file_that_is_not_an_object_of_strings_stops_the_load(
    tmp_path: Path, content: str
) -> None:
    write(tmp_path, "app-4.0.0-build1.json", content)
    with pytest.raises(ImproperlyConfigured, match="app-4.0.0-build1.json"):
        load_documents(tmp_path)


def test_a_missing_folder_stops_the_load(tmp_path: Path) -> None:
    with pytest.raises(ImproperlyConfigured, match="persisted"):
        load_documents(tmp_path / "missing")


def test_a_folder_with_no_documents_stops_the_load(tmp_path: Path) -> None:
    """With nothing allowed, production would refuse every request."""
    write(tmp_path, "README.txt", "not a document file")
    with pytest.raises(ImproperlyConfigured, match="no .json"):
        load_documents(tmp_path)


# --- which text runs -----------------------------------------------------------------------


def refused_with(code: str, query: str | None, extensions: Any, *, persisted_only: bool) -> None:
    with pytest.raises(ApplicationError) as refused:
        query_to_run(query, extensions, persisted_only=persisted_only)
    assert refused.value.extra == {"code": code}


@pytest.mark.parametrize("extensions", [None, {}, {"persistedQuery": None}, {"other": 1}])
def test_without_an_id_query_text_is_refused_when_only_persisted_queries_run(
    extensions: Any,
) -> None:
    refused_with("persisted_query_required", "{ serverVersion }", extensions, persisted_only=True)
    refused_with("persisted_query_required", None, extensions, persisted_only=True)


@pytest.mark.parametrize("extensions", [None, {}, {"persistedQuery": None}])
def test_without_an_id_query_text_runs_as_sent_when_the_switch_is_off(extensions: Any) -> None:
    assert (
        query_to_run("{ serverVersion }", extensions, persisted_only=False) == "{ serverVersion }"
    )
    assert query_to_run(None, extensions, persisted_only=False) is None


@pytest.mark.parametrize("persisted_only", [True, False])
@pytest.mark.parametrize("query", ["{ serverVersion }", ""])
def test_an_id_sent_with_query_text_is_refused_in_every_mode(
    query: str, persisted_only: bool
) -> None:
    """Apollo sends both only when it retries after a miss, and Core never asks it to: running
    either one would let a client choose text Core has not reviewed, or confuse which ran."""
    refused_with(
        "persisted_query_required",
        query,
        persisted_query(SERVER_VERSION_ID),
        persisted_only=persisted_only,
    )


@pytest.mark.parametrize("persisted_only", [True, False])
@pytest.mark.parametrize(
    "extensions",
    [
        persisted_query("sha256:" + "0" * 64),  # well formed, not allowed
        persisted_query(SERVER_VERSION_ID, version=2),
        persisted_query(SERVER_VERSION_ID, version="1"),
        {"persistedQuery": SERVER_VERSION_ID},  # not an object
        {"persistedQuery": [SERVER_VERSION_ID]},
        persisted_query([SERVER_VERSION_ID]),  # unhashable: must not reach the lookup
        persisted_query({"id": SERVER_VERSION_ID}),
        persisted_query(None),
        persisted_query(SERVER_VERSION_ID.removeprefix("sha256:")),
    ],
    ids=[
        "unknown",
        "version 2",
        "version as text",
        "a string",
        "a list",
        "a list id",
        "an object id",
        "a null id",
        "bare hex",
    ],
)
def test_an_unknown_or_malformed_id_is_not_found_in_every_mode(
    extensions: dict[str, Any], persisted_only: bool
) -> None:
    refused_with("persisted_query_not_found", None, extensions, persisted_only=persisted_only)


@pytest.mark.parametrize("persisted_only", [True, False])
def test_a_listed_id_runs_the_stored_text_in_every_mode(persisted_only: bool) -> None:
    extensions = {**persisted_query(SERVER_VERSION_ID), "clientLibrary": {"name": "@apollo/client"}}
    assert query_to_run(None, extensions, persisted_only=persisted_only) == SERVER_VERSION


def test_the_lookup_reads_the_allow_list_when_called(monkeypatch: pytest.MonkeyPatch) -> None:
    """So a test can allow a document of its own."""
    text = "query Other { serverVersion }"
    monkeypatch.setattr(persisted, "DOCUMENTS", {document_id(text): text})
    assert query_to_run(None, persisted_query(document_id(text)), persisted_only=True) == text
