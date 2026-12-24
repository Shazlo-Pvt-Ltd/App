from collections.abc import Callable

import strawberry
from django.conf import settings
from graphql import GraphQLError
from strawberry.extensions import DisableIntrospection, MaxAliasesLimiter
from strawberry.extensions.base_extension import SchemaExtension
from strawberry.tools import merge_types
from strawberry.types import ExecutionContext

from shazlo.api.checkout_graphql import CheckoutMutation, CheckoutQuery
from shazlo.api.closet_cart_graphql import ClosetCartMutation
from shazlo.api.extensions import (
    AppCheckMonitor,
    OperationMetrics,
    OperationSpanName,
    is_unexpected_error,
    mask_unexpected_errors,
)
from shazlo.api.public_config_graphql import PublicConfigQuery
from shazlo.api.review_graphql import ReviewMutation
from shazlo.api.validation import QuerySizeLimiter, query_rules
from shazlo.auth.account_graphql import AccountMutation, AccountQuery
from shazlo.auth.graphql import AuthMutation, AuthQuery
from shazlo.catalog.graphql import CatalogQuery
from shazlo.closets.graphql import ClosetMutation, ClosetQuery
from shazlo.feed.graphql import FeedMutation, FeedQuery
from shazlo.orders.graphql import CartMutation, CartQuery
from shazlo.orders.order_graphql import OrderMutation, OrderQuery
from shazlo.reviews.graphql import ReviewPhotoMutation, ReviewQuery

MAX_QUERY_DEPTH = 10
MAX_ALIASES = 15


@strawberry.type
class ServerQuery:
    @strawberry.field
    def server_version(self) -> str:
        return settings.APP_VERSION


# Each app exposes its own Query/Mutation types in <app>/graphql.py; they are merged here.
Query = merge_types(
    "Query",
    (
        ServerQuery,
        PublicConfigQuery,
        AuthQuery,
        AccountQuery,
        CatalogQuery,
        FeedQuery,
        ClosetQuery,
        CartQuery,
        OrderQuery,
        CheckoutQuery,
        ReviewQuery,
    ),
)
Mutation = merge_types(
    "Mutation",
    (
        AuthMutation,
        AccountMutation,
        FeedMutation,
        ClosetMutation,
        CartMutation,
        ClosetCartMutation,
        CheckoutMutation,
        OrderMutation,
        ReviewMutation,
        ReviewPhotoMutation,
    ),
)


class CoreSchema(strawberry.Schema):
    def process_errors(
        self, errors: list[GraphQLError], execution_context: ExecutionContext | None = None
    ) -> None:
        """Log only what someone must look at. Strawberry logs every error with its traceback, also
        "sold out" and "please sign in"; those are answers, counted by OperationMetrics."""
        super().process_errors([e for e in errors if is_unexpected_error(e)], execution_context)


def build_schema(*, introspection: bool, mask_errors: bool = True) -> strawberry.Schema:
    extensions: list[type[SchemaExtension] | Callable[[], SchemaExtension]] = [
        OperationSpanName,
        AppCheckMonitor,
        QuerySizeLimiter,
        lambda: query_rules(max_depth=MAX_QUERY_DEPTH),
        lambda: MaxAliasesLimiter(max_alias_count=MAX_ALIASES),
    ]
    if not introspection:
        extensions.append(lambda: DisableIntrospection())
    if mask_errors:
        extensions.append(mask_unexpected_errors)
    extensions.append(OperationMetrics)  # after the mask: see its docstring
    return CoreSchema(query=Query, mutation=Mutation, extensions=extensions)


# Unexpected errors are masked everywhere except local development (DEBUG), where you
# want to see them. Tests run with DEBUG off, so masking is exercised by the test suite.
schema = build_schema(introspection=settings.GRAPHQL_INTROSPECTION, mask_errors=not settings.DEBUG)
