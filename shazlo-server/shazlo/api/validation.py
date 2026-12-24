"""GraphQL validation rules of our own, for documents that are well formed but that a library or
the database would fail on. Each reports an ordinary error with the place in the query."""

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
from strawberry.extensions import AddValidationRules, QueryDepthLimiter

from shazlo.core.exceptions import ApplicationError
from shazlo.core.storable import text_problem

UNUSABLE_TEXT = "Some of the text cannot be used"


def unusable_text(fields: dict[str, str]) -> ApplicationError:
    return ApplicationError(UNUSABLE_TEXT, {"code": "validation_error", "fields": fields})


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
