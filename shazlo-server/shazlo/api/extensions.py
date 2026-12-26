import time
from collections.abc import AsyncIterator, Iterator
from typing import cast

from django.conf import settings
from graphql import GraphQLError, OperationDefinitionNode
from opentelemetry import trace
from strawberry.extensions import MaskErrors, SchemaExtension

from shazlo.auth.app_check import HEADER, app_check_observe
from shazlo.auth.context import GraphQLContext
from shazlo.core.exceptions import ApplicationError
from shazlo.core.observability.metrics import meter

OPERATIONS = meter.create_histogram(
    "graphql.operation.duration",
    unit="s",
    description="GraphQL operations by name and by how they ended: ok, or the error code",
    # 0.8 s is the feed's limit (docs/architecture.md section 9.1).
    explicit_bucket_boundaries_advisory=[0.01, 0.025, 0.05, 0.1, 0.2, 0.4, 0.8, 1.5, 3, 10],
)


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

    A value of the wrong type does carry an exception, the one that says what is wrong with it.
    It is the caller's mistake all the same: GraphQL finds it before anything runs, so the error
    points at the document and has no path to a field.
    """
    original = error.original_error
    if original is None or isinstance(original, ApplicationError):
        return False
    return error.path is not None or not error.nodes


def mask_unexpected_errors() -> MaskErrors:
    """Replace the message of unexpected errors, so database errors, bugs and stack details
    never reach a client. The real exception is still logged by Strawberry."""
    return MaskErrors(should_mask_error=is_unexpected_error, error_message="Unexpected error")


class OperationMetrics(SchemaExtension):
    """Time every operation and note how it ended. Listed after the error mask, so that it sees
    the real errors: extensions finish in reverse order."""

    def on_operation(self) -> Iterator[None]:
        started = time.perf_counter()
        yield
        labels = {"operation": self._operation(), "outcome": self._outcome()}
        OPERATIONS.record(time.perf_counter() - started, labels)

    def _operation(self) -> str:
        """The name in the document, never the one in the request: every value of a label is kept
        as a series of its own, so a client must not be able to make them up. In production the
        documents are the ones in the persisted-query list."""
        document = self.execution_context.graphql_document
        for node in document.definitions if document else ():
            if isinstance(node, OperationDefinitionNode) and node.name:
                return node.name.value
        return "unknown"

    def _outcome(self) -> str:
        result = self.execution_context.result
        errors: list[GraphQLError] = getattr(result, "errors", None) or []
        if any(is_unexpected_error(error) for error in errors):
            return "internal_error"
        for error in errors:
            if isinstance(error.original_error, ApplicationError):
                return str(error.original_error.extra.get("code", "refused"))
        return "invalid_query" if errors else "ok"
