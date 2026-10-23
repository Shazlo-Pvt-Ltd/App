from collections.abc import Iterator

from graphql.error import GraphQLError
from opentelemetry import trace
from strawberry.extensions import MaskErrors, SchemaExtension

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
