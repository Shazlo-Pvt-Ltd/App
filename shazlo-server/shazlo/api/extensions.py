from collections.abc import AsyncIterator, Iterator
from typing import cast

from django.conf import settings
from graphql.error import GraphQLError
from opentelemetry import trace
from strawberry.extensions import MaskErrors, SchemaExtension

from shazlo.auth.app_check import HEADER, app_check_observe
from shazlo.auth.context import GraphQLContext
from shazlo.core.exceptions import ApplicationError


class OperationSpanName(SchemaExtension):
    """Every request is POST /graphql; rename the request span to the operation
    so traces are searchable. Deliberately no per-resolver spans."""

    def on_execute(self) -> Iterator[None]:
        name = self.execution_context.operation_name or "anonymous"
        span = trace.get_current_span()
        span.update_name(f"graphql {name}")
        span.set_attribute("graphql.operation.name", name)
        yield


class AppCheckMonitor(SchemaExtension):
    """B7a: check each operation's App Check token and count the outcome, refusing nothing.
    Runs after validation, so a query GraphQL itself refuses is not counted, and the operation
    type is known (B7b will enforce on mutations, so the count is split by it). Async, because
    /graphql runs the schema asynchronously and enforcement will have to wait for the check.
    Off while FIREBASE_PROJECT_NUMBER is unset (development and tests)."""

    async def on_execute(self) -> AsyncIterator[None]:
        if settings.FIREBASE_PROJECT_NUMBER:
            execution = self.execution_context
            request = cast(GraphQLContext, execution.context).request
            await app_check_observe(
                request.headers.get(HEADER),
                operation_type=execution.operation_type.value,
                operation=execution.operation_name or "anonymous",
            )
        yield


def is_unexpected_error(error: GraphQLError) -> bool:
    """True for an exception raised by our own code that is not an ApplicationError.

    Query problems found by GraphQL itself (syntax errors, unknown fields, depth and alias
    limits) have no original exception and are safe to show. ApplicationError is the
    deliberate, client-facing kind of error.
    """
    original = error.original_error
    return original is not None and not isinstance(original, ApplicationError)


def mask_unexpected_errors() -> MaskErrors:
    """Replace the message of unexpected errors, so database errors, bugs and stack details
    never reach a client. The real exception is still logged by Strawberry."""
    return MaskErrors(should_mask_error=is_unexpected_error, error_message="Unexpected error")
