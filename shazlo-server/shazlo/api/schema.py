from collections.abc import Callable

import strawberry
from django.conf import settings
from strawberry.extensions import DisableIntrospection, MaxAliasesLimiter, QueryDepthLimiter
from strawberry.extensions.base_extension import SchemaExtension

from shazlo.api.extensions import OperationSpanName, mask_unexpected_errors


# Each app exposes its own Query/Mutation types in <app>/graphql.py; merge them
# here with strawberry.tools.merge_types as they appear.
@strawberry.type
class Query:
    @strawberry.field
    def server_version(self) -> str:
        return settings.APP_VERSION


def build_schema(*, introspection: bool, mask_errors: bool = True) -> strawberry.Schema:
    extensions: list[type[SchemaExtension] | Callable[[], SchemaExtension]] = [
        OperationSpanName,
        lambda: QueryDepthLimiter(max_depth=10),
        lambda: MaxAliasesLimiter(max_alias_count=15),
    ]
    if not introspection:
        extensions.append(lambda: DisableIntrospection())
    if mask_errors:
        extensions.append(mask_unexpected_errors)
    return strawberry.Schema(query=Query, extensions=extensions)


# Unexpected errors are masked everywhere except local development (DEBUG), where you
# want to see them. Tests run with DEBUG off, so masking is exercised by the test suite.
schema = build_schema(introspection=settings.GRAPHQL_INTROSPECTION, mask_errors=not settings.DEBUG)
