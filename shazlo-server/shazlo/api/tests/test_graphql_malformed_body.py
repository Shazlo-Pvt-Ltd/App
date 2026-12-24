"""/graphql bodies that are JSON but not a request: refused with 400, like any body Strawberry
cannot read, never a 500 (a 500 is logged and alerted on as a bug, and anyone can send these)."""

from typing import Any

import pytest
from django.conf import settings
from django.test import Client

pytestmark = pytest.mark.django_db

# Within the body limit (two bytes a level), but deeper than Python's JSON parser recurses on
# any platform: Linux, where Core runs, gives up near 10,000 levels; Windows far sooner.
DEPTH = 30_000


def post(body: bytes) -> Any:
    return Client().post("/graphql", body, content_type="application/json")


def assert_bad_request(response: Any, reason: bytes) -> None:
    """Strawberry's own answer to a body it cannot read: plain text, not a GraphQL body."""
    assert response.status_code == 400
    assert response["Content-Type"] == "text/plain"
    assert response.content == reason


@pytest.mark.parametrize("body", [b"5", b'"query"', b"null", b"true", b"1.5"])
def test_a_json_scalar_is_refused_as_a_bad_request(body: bytes) -> None:
    assert_bad_request(post(body), b"The request body must be a JSON object")


@pytest.mark.parametrize(
    "body",
    [
        b"[" * DEPTH + b"]" * DEPTH,
        b'{"query": "{ serverVersion }", "variables": {"a": ' + b"[" * DEPTH + b"]" * DEPTH + b"}}",
    ],
    ids=["nested lists", "nested variables"],
)
def test_json_nested_too_deeply_to_parse_is_refused_as_a_bad_request(body: bytes) -> None:
    assert len(body) <= settings.GRAPHQL_MAX_BODY_BYTES  # refused for its shape, not its size
    assert_bad_request(post(body), b"Unable to parse request body as JSON")


def test_a_number_python_will_not_read_is_refused_as_a_bad_request() -> None:
    """Python stops at 4,300 digits, with a ValueError that is not a JSONDecodeError."""
    body = b'{"query": "{ serverVersion }", "variables": {"a": ' + b"9" * 5000 + b"}}"
    assert_bad_request(post(body), b"Unable to parse request body as JSON")


def test_a_list_is_still_read_as_a_batch_and_refused_as_one() -> None:
    assert_bad_request(post(b'[{"query": "{ serverVersion }"}]'), b"Batching is not enabled")


def test_an_object_still_runs() -> None:
    response = post(b'{"query": "{ serverVersion }"}')
    assert response.json() == {"data": {"serverVersion": settings.APP_VERSION}}
