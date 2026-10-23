"""Unexpected errors must never leak details to a client."""

import logging

import pytest
import strawberry
from graphql import ExecutionResult

from conftest import GraphQL
from shazlo.api.extensions import mask_unexpected_errors
from shazlo.core.exceptions import ApplicationError


@strawberry.type
class Query:
    @strawberry.field
    def boom(self) -> str:
        raise RuntimeError("secret internal detail: password=hunter2")

    @strawberry.field
    def flaky(self) -> str | None:
        raise RuntimeError("another secret")

    @strawberry.field
    def refused(self) -> str:
        raise ApplicationError("Out of stock", {"code": "stock_unavailable"})

    @strawberry.field
    def fine(self) -> str:
        return "ok"


schema = strawberry.Schema(query=Query, extensions=[mask_unexpected_errors])


def run(query: str) -> ExecutionResult:
    return schema.execute_sync(query)  # type: ignore[return-value]


def test_an_unexpected_exception_is_replaced_by_a_generic_message() -> None:
    result = run("{ boom }")
    assert result.errors is not None
    assert [error.message for error in result.errors] == ["Unexpected error"]
    assert "hunter2" not in str(result.errors)


def test_an_unexpected_exception_is_still_logged_for_the_team(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.ERROR):
        run("{ boom }")
    assert "secret internal detail" in caplog.text


def test_an_application_error_keeps_its_message_and_code() -> None:
    result = run("{ refused }")
    assert result.errors is not None
    error = result.errors[0]
    assert error.message == "Out of stock"
    assert (error.extensions or {})["code"] == "stock_unavailable"


def test_graphql_validation_errors_are_not_masked() -> None:
    result = run("{ doesNotExist }")
    assert result.errors is not None
    assert "doesNotExist" in result.errors[0].message


def test_a_failing_nullable_field_does_not_hide_a_good_one() -> None:
    result = run("{ fine flaky }")
    assert result.data == {"fine": "ok", "flaky": None}
    assert result.errors is not None
    assert [error.message for error in result.errors] == ["Unexpected error"]


def test_the_real_schema_masks_nothing_it_should_show(graphql: GraphQL) -> None:
    body = graphql("{ " + "a: serverVersion " * 20 + "}")
    assert "errors" in body
    assert body["errors"][0]["message"] != "Unexpected error"  # the alias-limit message is shown
