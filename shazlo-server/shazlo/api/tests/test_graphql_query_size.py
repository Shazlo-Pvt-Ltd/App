"""A short query can stand for a huge one: each fragment names the next one twice, and thirty lines
become a billion fields. Such a query is refused before anything walks through it."""

import json
import time
from pathlib import Path

import pytest

from conftest import GraphQL
from shazlo.api.validation import MAX_NESTING, MAX_SELECTIONS, too_large

pytestmark = pytest.mark.django_db

TOO_LARGE = (
    f"The query is too large: with its fragments filled in it may have {MAX_SELECTIONS} "
    f"selections, {MAX_NESTING} levels deep"
)


def chain(length: int, copies: int = 1) -> str:
    """Fragments that each name the next one, `copies` times."""
    links = " ".join(
        f"fragment f{i} on Query {{ {f'...f{i + 1} ' * copies}}}" for i in range(length)
    )
    return f"{{ ...f0 }} {links} fragment f{length} on Query {{ __typename }}"


@pytest.mark.parametrize(
    "query",
    [
        chain(20, copies=2),
        chain(60, copies=2),
        chain(5, copies=20),
        chain(400),  # not many, but a library would go 400 levels deep and crash
        chain(1200),
        chain(20, copies=2).replace("{ __typename }", "{ ...f0 }"),
        "{ " + "serverVersion " * 4000 + "}",
        " ".join(f"query q{i} {{ serverVersion }}" for i in range(1500)),
    ],
    ids=[
        "doubling",
        "doubling 60",
        "20 wide",
        "long",
        "longer",
        "doubling in a circle",
        "flat",
        "operations",
    ],
)
def test_a_query_that_is_too_large_is_refused_at_once(
    graphql: GraphQL, query: str, caplog: pytest.LogCaptureFixture
) -> None:
    started = time.monotonic()
    body = graphql(query)
    assert time.monotonic() - started < 1
    assert [error["message"] for error in body["errors"]] == [TOO_LARGE]
    assert body["data"] is None
    assert [record for record in caplog.records if record.levelname == "ERROR"] == []


def test_fragments_that_are_not_too_large_still_work(graphql: GraphQL) -> None:
    assert graphql(chain(5, copies=2))["data"] == {"__typename": "Query"}


def test_a_fragment_that_contains_itself_is_named(graphql: GraphQL) -> None:
    query = "{ ...a } fragment a on Query { ...b } fragment b on Query { ...a }"
    (error,) = graphql(query)["errors"]
    assert error["message"] == "Cannot spread fragment 'a' within itself via 'b'."


def test_a_missing_fragment_still_gets_its_own_message(graphql: GraphQL) -> None:
    (error,) = graphql("{ ...nope }")["errors"]
    assert error["message"] == "Unknown fragment 'nope'."


def test_the_apps_own_queries_are_nowhere_near_the_limit() -> None:
    from graphql import parse

    folder = Path(__file__).resolve().parents[1] / "persisted_documents"
    documents = [
        document
        for file in folder.glob("*.json")
        for document in json.loads(file.read_text()).values()
    ]
    assert documents
    for document in documents:
        assert not too_large(parse(document), selections=MAX_SELECTIONS // 5, nesting=15)
