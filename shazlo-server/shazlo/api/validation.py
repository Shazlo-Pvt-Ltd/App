"""GraphQL validation rules of our own, for documents that are well formed but that a library or
the database would fail on. Each reports an ordinary error with the place in the query."""

from collections.abc import Iterator
from typing import Any

from graphql import (
    DocumentNode,
    ExecutableDefinitionNode,
    FragmentDefinitionNode,
    FragmentSpreadNode,
    GraphQLError,
    SelectionSetNode,
    StringValueNode,
    ValidationContext,
    ValidationRule,
)
from strawberry.extensions import AddValidationRules, QueryDepthLimiter, SchemaExtension

from shazlo.core.exceptions import ApplicationError
from shazlo.core.storable import text_problem

UNUSABLE_TEXT = "Some of the text cannot be used"
# Our largest query has about 60 selections, 6 levels deep.
MAX_SELECTIONS = 1000
MAX_NESTING = 50


def unusable_text(fields: dict[str, str]) -> ApplicationError:
    return ApplicationError(UNUSABLE_TEXT, {"code": "validation_error", "fields": fields})


class QuerySizeLimiter(SchemaExtension):
    """Refuses a query that is too large once its fragments are filled in, before any rule runs:
    Strawberry's depth and alias limits visit every copy of a fragment, one call inside another, so
    818 bytes took them seconds and a long chain of fragments crashed them. First in the list."""

    def on_validate(self) -> Iterator[None]:
        document = self.execution_context.graphql_document
        if document is not None and too_large(document):
            # With errors already there, Strawberry does not run the rules.
            self.execution_context.pre_execution_errors = [
                GraphQLError(
                    "The query is too large: with its fragments filled in it may have "
                    f"{MAX_SELECTIONS} selections, {MAX_NESTING} levels deep"
                )
            ]
        yield


def too_large(
    document: DocumentNode, *, selections: int = MAX_SELECTIONS, nesting: int = MAX_NESTING
) -> bool:
    """Walks through the query as the rules would, but gives up at the limit."""
    fragments = {
        d.name.value: d.selection_set
        for d in document.definitions
        if isinstance(d, FragmentDefinitionNode)
    }
    # Each with the fragments it is inside: one that contains itself is not followed again, and
    # graphql-core's rule names it.
    waiting: list[tuple[SelectionSetNode, int, frozenset[str]]] = [
        (d.selection_set, 1, frozenset())
        for d in document.definitions
        if isinstance(d, ExecutableDefinitionNode) and not isinstance(d, FragmentDefinitionNode)
    ]
    seen = 0
    while waiting:
        selection_set, level, inside = waiting.pop()
        seen += len(selection_set.selections)
        if seen > selections or level > nesting:
            return True
        for selection in selection_set.selections:
            if isinstance(selection, FragmentSpreadNode):
                name = selection.name.value
                if name in fragments and name not in inside:  # another rule refuses an unknown one
                    waiting.append((fragments[name], level + 1, inside | {name}))
            elif selection.selection_set is not None:  # type: ignore[attr-defined]
                waiting.append((selection.selection_set, level + 1, inside))  # type: ignore[attr-defined]
    return False


class EmptySelection(ValidationRule):
    """`{ orders {} }`: graphql-core's parser lets it through although the specification does not,
    and no standard rule mentions it."""

    def enter_selection_set(self, node: SelectionSetNode, *_: Any) -> None:
        if not node.selections:
            self.report_error(GraphQLError("A selection must name at least one field", node))


class StorableLiterals(ValidationRule):
    """Text written into the query itself ("a\\u0000b"), held to what the view asks of variables."""

    def enter_string_value(self, node: StringValueNode, *_: Any) -> None:
        problem = text_problem(node.value)
        if problem is not None:
            error = unusable_text({})
            self.report_error(
                GraphQLError(f"{error.message}: it {problem}", node, original_error=error)
            )


def depth_limit(max_depth: int) -> type[ValidationRule]:
    """Strawberry's depth limit, skipped for a document it would crash on. Another rule refuses
    such a document (EmptySelection, or graphql-core's for unknown fragments), so none runs
    without its depth having been checked."""
    limit: Any = QueryDepthLimiter(max_depth=max_depth).validation_rules[0]

    class DepthLimit(limit):  # type: ignore[misc]  # it does all its work in __init__
        def __init__(self, context: ValidationContext) -> None:
            if _depth_can_be_counted(context.document):
                super().__init__(context)
            else:
                ValidationRule.__init__(self, context)

    return DepthLimit


def _depth_can_be_counted(document: DocumentNode) -> bool:
    fragments = {
        d.name.value for d in document.definitions if isinstance(d, FragmentDefinitionNode)
    }
    waiting = [
        d.selection_set for d in document.definitions if isinstance(d, ExecutableDefinitionNode)
    ]
    while waiting:
        selections = waiting.pop().selections
        if not selections:
            return False
        for selection in selections:
            if isinstance(selection, FragmentSpreadNode):
                if selection.name.value not in fragments:
                    return False
            elif selection.selection_set is not None:  # type: ignore[attr-defined]
                waiting.append(selection.selection_set)  # type: ignore[attr-defined]
    return True


def query_rules(*, max_depth: int) -> AddValidationRules:
    return AddValidationRules([depth_limit(max_depth), EmptySelection, StorableLiterals])
