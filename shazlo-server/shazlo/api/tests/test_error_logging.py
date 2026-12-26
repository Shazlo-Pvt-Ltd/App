"""An ERROR line in the log means someone has to look. "Sold out" is an answer, not an error."""

import logging

import pytest

from conftest import GraphQL
from shazlo.api import schema as schema_module
from shazlo.core.exceptions import ApplicationError


def errors_logged(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.levelno >= logging.ERROR]


def test_a_refusal_is_not_logged_as_an_error(
    graphql: GraphQL, caplog: pytest.LogCaptureFixture
) -> None:
    body = graphql("{ cart { subtotalPaise } }")
    assert body["errors"][0]["extensions"]["code"] == "unauthenticated", body
    assert errors_logged(caplog) == []


def test_a_query_that_makes_no_sense_is_not_our_error(
    graphql: GraphQL, caplog: pytest.LogCaptureFixture
) -> None:
    assert graphql("{ doesNotExist }")["errors"]
    assert graphql("{ me { ")["errors"]
    assert errors_logged(caplog) == []


def test_a_bug_is_logged_once_even_next_to_a_refusal(
    graphql: GraphQL, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*_: object, **__: object) -> None:
        raise RuntimeError("the database said no")

    def refused(*_: object, **__: object) -> None:
        raise ApplicationError("No", {"code": "no"})

    query = schema_module.schema._schema.query_type
    assert query is not None
    monkeypatch.setattr(query.fields["serverVersion"], "resolve", broken)
    monkeypatch.setattr(query.fields["publicConfig"], "resolve", refused)
    body = graphql("{ serverVersion publicConfig { termsVersion } }")
    assert body["errors"]
    logged = errors_logged(caplog)
    assert len(logged) == 1 and "the database said no" in logged[0]
