"""Permission classes, tested on a small schema made just for these tests."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import strawberry
from django.conf import settings
from django.http import HttpResponse
from django.test import RequestFactory
from strawberry.types import Info

from shazlo.auth.context import GraphQLContext, authenticate_header
from shazlo.auth.jwt import issue_access_token
from shazlo.auth.permissions import IsAuthenticated, IsCustomer

USER_ID = uuid.UUID("33333333-3333-3333-3333-333333333333")


@strawberry.type
class Query:
    @strawberry.field
    def public(self) -> str:
        return "open"

    @strawberry.field(permission_classes=[IsAuthenticated])
    def signed_in(self, info: Info) -> str:
        return "hello"

    @strawberry.field(permission_classes=[IsCustomer])
    def customers_only(self, info: Info) -> str:
        return "welcome"


schema = strawberry.Schema(query=Query)


def run(query: str, authorization: str | None = None) -> Any:
    context = GraphQLContext(
        request=RequestFactory().post("/graphql"),
        response=HttpResponse(),
        auth=authenticate_header(authorization),
    )
    return schema.execute_sync(query, context_value=context)


def bearer(role: str, *, expired: bool = False) -> str:
    issued_at = None
    if expired:
        issued_at = datetime.now(UTC) - settings.JWT_ACCESS_TTL - timedelta(minutes=1)
    return f"Bearer {issue_access_token(USER_ID, role, now=issued_at)}"  # type: ignore[arg-type]


def error_extensions(result: Any) -> dict[str, Any]:
    assert result.errors, "expected an error"
    return result.errors[0].extensions or {}


def test_public_fields_need_no_token() -> None:
    assert run("{ public }").data == {"public": "open"}


def test_public_fields_still_work_with_an_expired_or_garbage_token() -> None:
    assert run("{ public }", bearer("guest", expired=True)).data == {"public": "open"}
    assert run("{ public }", "Bearer garbage").data == {"public": "open"}


def test_a_protected_field_without_a_token_is_refused() -> None:
    result = run("{ signedIn }")
    assert result.data is None
    extensions = error_extensions(result)
    assert extensions["code"] == "unauthenticated"
    assert extensions["extra"]["reason"] == "missing"


def test_an_expired_token_tells_the_app_to_refresh() -> None:
    extensions = error_extensions(run("{ signedIn }", bearer("customer", expired=True)))
    assert extensions["code"] == "unauthenticated"
    assert extensions["extra"]["reason"] == "expired"


def test_a_garbage_token_tells_the_app_to_log_in_again() -> None:
    extensions = error_extensions(run("{ signedIn }", "Bearer garbage"))
    assert extensions["extra"]["reason"] == "invalid"


def test_guests_and_customers_may_use_signed_in_fields() -> None:
    assert run("{ signedIn }", bearer("guest")).data == {"signedIn": "hello"}
    assert run("{ signedIn }", bearer("customer")).data == {"signedIn": "hello"}


def test_customers_may_use_customer_only_fields() -> None:
    assert run("{ customersOnly }", bearer("customer")).data == {"customersOnly": "welcome"}


def test_guests_are_asked_to_sign_up_for_customer_only_fields() -> None:
    result = run("{ customersOnly }", bearer("guest"))
    assert result.data is None
    assert error_extensions(result)["code"] == "signup_required"


def test_customer_only_fields_refuse_callers_with_no_token() -> None:
    assert error_extensions(run("{ customersOnly }"))["code"] == "unauthenticated"
