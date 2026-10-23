"""The Authorization header travelling through the real GraphQLView into the resolvers.

The real schema has no protected field yet, so the "who is calling" tests use the real
view class with a small test schema. The public-query tests use the real /graphql URL.
"""

import json
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any, cast

import strawberry
from asgiref.sync import async_to_sync
from django.conf import settings
from django.http import HttpResponse
from django.test import AsyncRequestFactory
from strawberry.types import Info

from conftest import GraphQL
from shazlo.api.views import GraphQLView
from shazlo.auth.context import GraphQLContext
from shazlo.auth.jwt import issue_access_token
from shazlo.auth.permissions import IsAuthenticated, IsCustomer

USER_ID = uuid.UUID("44444444-4444-4444-4444-444444444444")


@strawberry.type
class Query:
    @strawberry.field(permission_classes=[IsAuthenticated])
    def who(self, info: Info) -> str:
        context: GraphQLContext = info.context
        assert context.auth.claims is not None
        return f"{context.auth.claims.role}:{context.auth.claims.user_id}"

    @strawberry.field(permission_classes=[IsCustomer])
    def customers_only(self) -> str:
        return "welcome"


# as_view() is typed as a plain function, but this view is async, so say what it returns.
view = cast(
    Callable[..., Awaitable[HttpResponse]],
    GraphQLView.as_view(schema=strawberry.Schema(query=Query)),
)


def call(query: str, authorization: str | None = None) -> dict[str, Any]:
    """POST to the real view. Headers go in `headers=`; AsyncRequestFactory ignores
    `HTTP_AUTHORIZATION` extras."""
    kwargs: dict[str, Any] = {}
    if authorization:
        kwargs["headers"] = {"Authorization": authorization}
    request = AsyncRequestFactory().post(
        "/graphql", data=json.dumps({"query": query}), content_type="application/json", **kwargs
    )
    response = async_to_sync(view)(request)
    body: dict[str, Any] = json.loads(response.content)
    return body


def code_of(body: dict[str, Any]) -> tuple[str, str | None]:
    extensions = body["errors"][0]["extensions"]
    return extensions["code"], extensions["extra"].get("reason")


def test_a_valid_token_reaches_the_resolver_with_the_right_identity() -> None:
    token = issue_access_token(USER_ID, "customer")
    assert call("{ who }", f"Bearer {token}")["data"] == {"who": f"customer:{USER_ID}"}


def test_the_bearer_scheme_is_case_insensitive_over_http() -> None:
    token = issue_access_token(USER_ID, "guest")
    assert call("{ who }", f"bearer {token}")["data"] == {"who": f"guest:{USER_ID}"}


def test_no_header_means_unauthenticated_over_http() -> None:
    assert code_of(call("{ who }")) == ("unauthenticated", "missing")


def test_a_garbage_token_is_invalid_over_http() -> None:
    assert code_of(call("{ who }", "Bearer garbage")) == ("unauthenticated", "invalid")


def test_a_guest_is_asked_to_sign_up_over_http() -> None:
    token = issue_access_token(USER_ID, "guest")
    body = call("{ customersOnly }", f"Bearer {token}")
    assert body["errors"][0]["extensions"]["code"] == "signup_required"


def test_a_customer_passes_the_customer_only_field_over_http() -> None:
    token = issue_access_token(USER_ID, "customer")
    assert call("{ customersOnly }", f"Bearer {token}")["data"] == {"customersOnly": "welcome"}


def test_a_valid_token_does_not_break_a_public_query(graphql: GraphQL) -> None:
    token = issue_access_token(uuid.uuid4(), "customer")
    assert graphql("{ serverVersion }", token=token) == {"data": {"serverVersion": "dev"}}


def test_an_expired_token_does_not_break_a_public_query(graphql: GraphQL) -> None:
    long_ago = datetime.now(UTC) - settings.JWT_ACCESS_TTL - timedelta(minutes=1)
    token = issue_access_token(uuid.uuid4(), "customer", now=long_ago)
    assert graphql("{ serverVersion }", token=token) == {"data": {"serverVersion": "dev"}}


def test_a_garbage_token_does_not_break_a_public_query(graphql: GraphQL) -> None:
    assert graphql("{ serverVersion }", token="garbage") == {"data": {"serverVersion": "dev"}}
