"""The Authorization header travelling through the real GraphQLView into the resolvers.

The real schema has few protected fields, so the "who is calling" tests use the real view class
with a small test schema. The public-query tests use the real /graphql URL.
"""

import json
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Any, cast

import pytest
import strawberry
from asgiref.sync import async_to_sync
from django.http import HttpResponse
from django.test import AsyncRequestFactory
from strawberry.types import Info

from conftest import GraphQL
from shazlo.api.views import GraphQLView
from shazlo.auth import context as auth_context
from shazlo.auth.context import context_of
from shazlo.auth.firebase import GoogleKeySource, KeySourceError
from shazlo.auth.permissions import IsAuthenticated, IsCustomer
from shazlo.auth.tests.firebase_support import FirebaseKit, new_uid
from shazlo.users.tests.factories import UserFactory

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]


@strawberry.type
class Query:
    @strawberry.field
    def public(self) -> str:
        return "open"

    @strawberry.field(permission_classes=[IsAuthenticated])
    async def who(self, info: Info) -> str:
        principal = await context_of(info).auth.principal()
        return f"{principal.role}:{principal.user_id}"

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
    if authorization is not None:
        kwargs["headers"] = {"Authorization": authorization}
    request = AsyncRequestFactory().post(
        "/graphql", data=json.dumps({"query": query}), content_type="application/json", **kwargs
    )
    body: dict[str, Any] = json.loads(async_to_sync(view)(request).content)
    return body


def reason_of(body: dict[str, Any]) -> tuple[str, str | None]:
    extensions = body["errors"][0]["extensions"]
    return extensions["code"], extensions["extra"].get("reason")


def account(uid: str, *, guest: bool) -> None:
    UserFactory.create(external_auth_id=uid, is_guest=guest, email="" if guest else "a@example.com")


# --- who the caller is ----------------------------------------------------------------


def test_a_valid_token_reaches_the_resolver_with_the_right_identity(
    firebase: FirebaseKit,
) -> None:
    uid = new_uid()
    account(uid, guest=False)
    body = call("{ who }", f"Bearer {firebase.phone_token(uid=uid)}")
    role, _, user_id = body["data"]["who"].partition(":")
    assert role == "customer"
    assert user_id  # the Core user id, not the Firebase uid
    assert uid not in body["data"]["who"]


def test_the_bearer_scheme_is_case_insensitive_over_http(firebase: FirebaseKit) -> None:
    uid = new_uid()
    account(uid, guest=True)
    body = call("{ who }", f"bearer {firebase.token(uid=uid)}")
    assert body["data"]["who"].startswith("guest:")


def test_no_header_means_unauthenticated_over_http() -> None:
    assert reason_of(call("{ who }")) == ("unauthenticated", "missing")


@pytest.mark.parametrize("header", ["Bearer garbage", "Token abc", "Bearer ", "Bearer", "abc"])
def test_a_malformed_or_garbage_credential_is_invalid_over_http(header: str) -> None:
    assert reason_of(call("{ who }", header)) == ("unauthenticated", "invalid")


def test_an_expired_token_tells_the_app_to_refresh_it(firebase: FirebaseKit) -> None:
    long_ago = datetime.now(UTC) - timedelta(hours=2)
    token = firebase.token(issued_at=long_ago)
    assert reason_of(call("{ who }", f"Bearer {token}")) == ("unauthenticated", "expired")


def test_a_valid_token_with_no_account_yet_says_so(firebase: FirebaseKit) -> None:
    assert reason_of(call("{ who }", f"Bearer {firebase.token()}")) == (
        "unauthenticated",
        "no_account",
    )


def test_a_sign_in_method_we_do_not_allow_is_refused_with_its_own_reason(
    firebase: FirebaseKit,
) -> None:
    token = firebase.token(provider="facebook.com")
    assert reason_of(call("{ who }", f"Bearer {token}")) == (
        "unauthenticated",
        "provider_not_allowed",
    )


# --- permissions ----------------------------------------------------------------------


def test_a_guest_is_asked_to_sign_up_for_customer_only_fields(firebase: FirebaseKit) -> None:
    uid = new_uid()
    account(uid, guest=True)
    body = call("{ customersOnly }", f"Bearer {firebase.token(uid=uid)}")
    assert body["errors"][0]["extensions"]["code"] == "signup_required"
    assert body["data"] is None


def test_a_customer_passes_the_customer_only_field(firebase: FirebaseKit) -> None:
    uid = new_uid()
    account(uid, guest=False)
    body = call("{ customersOnly }", f"Bearer {firebase.phone_token(uid=uid)}")
    assert body["data"] == {"customersOnly": "welcome"}


def test_customer_only_fields_refuse_callers_with_no_token() -> None:
    assert reason_of(call("{ customersOnly }")) == ("unauthenticated", "missing")


# --- public fields never judge the token ----------------------------------------------


@pytest.mark.parametrize(
    "header",
    [None, "Bearer garbage", "Token abc", "Bearer "],
    ids=["none", "garbage", "scheme", "empty"],
)
def test_public_fields_work_whatever_the_token(header: str | None) -> None:
    assert call("{ public }", header)["data"] == {"public": "open"}


def test_public_fields_work_with_an_expired_token(firebase: FirebaseKit) -> None:
    token = firebase.token(issued_at=datetime.now(UTC) - timedelta(hours=2))
    assert call("{ public }", f"Bearer {token}")["data"] == {"public": "open"}


def test_a_public_query_does_no_token_work_at_all(
    firebase: FirebaseKit, monkeypatch: pytest.MonkeyPatch
) -> None:
    def forbidden(*args: Any, **kwargs: Any) -> Any:
        raise AssertionError("the token must not be looked at for a public field")

    monkeypatch.setattr(auth_context, "resolve_principal", forbidden)
    monkeypatch.setattr(auth_context, "verify_identity", forbidden)
    assert call("{ public }", f"Bearer {firebase.token()}")["data"] == {"public": "open"}


def test_the_real_endpoint_serves_public_fields_with_any_token(
    graphql: GraphQL, firebase: FirebaseKit
) -> None:
    assert graphql("{ serverVersion }", token="garbage") == {"data": {"serverVersion": "dev"}}
    assert graphql("{ serverVersion }", token=firebase.token())["data"] == {"serverVersion": "dev"}


# --- the work is done once per request ------------------------------------------------


def test_two_protected_fields_in_one_request_resolve_the_token_once(
    firebase: FirebaseKit, monkeypatch: pytest.MonkeyPatch
) -> None:
    uid = new_uid()
    account(uid, guest=False)
    real = auth_context.resolve_principal
    calls: list[str] = []

    async def counting(token: str, *, strict: bool = False) -> Any:
        calls.append(token)
        return await real(token, strict=strict)

    monkeypatch.setattr(auth_context, "resolve_principal", counting)
    body = call("{ a: who b: who c: customersOnly }", f"Bearer {firebase.phone_token(uid=uid)}")
    assert "errors" not in body
    assert len(calls) == 1


def test_a_failure_is_remembered_for_the_request_too(
    firebase: FirebaseKit, monkeypatch: pytest.MonkeyPatch
) -> None:
    real = auth_context.resolve_principal
    calls: list[str] = []

    async def counting(token: str, *, strict: bool = False) -> Any:
        calls.append(token)
        return await real(token, strict=strict)

    monkeypatch.setattr(auth_context, "resolve_principal", counting)
    body = call("{ a: who b: who }", f"Bearer {firebase.token()}")
    assert body["errors"][0]["extensions"]["extra"]["reason"] == "no_account"
    assert len(calls) == 1  # the second field did not check the token again


# --- our own outage is not the caller's fault -----------------------------------------


def test_when_the_signing_keys_cannot_be_fetched_the_app_is_told_to_retry_not_to_sign_out(
    firebase: FirebaseKit, monkeypatch: pytest.MonkeyPatch
) -> None:
    def down(self: GoogleKeySource) -> Any:
        raise KeySourceError("google is unreachable")

    monkeypatch.setattr(GoogleKeySource, "fetch", down)
    body = call("{ who }", f"Bearer {firebase.token()}")
    assert body["errors"][0]["extensions"]["code"] == "service_unavailable"
