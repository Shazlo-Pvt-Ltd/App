"""The `me` query and the auth mutations: guestStart, signUp, login, refreshToken, logout,
logoutAll, accountDelete.

Resolvers are thin: they read who is calling from the context, call a service, and shape
the result. The services are synchronous (Django ORM), so each call goes through
sync_to_async. Rules and error codes live in auth/services.py and users/services.py.
"""

from datetime import datetime
from typing import cast

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.context import GraphQLContext
from shazlo.auth.jwt import InvalidToken
from shazlo.auth.permissions import IsAuthenticated
from shazlo.auth.services import (
    TokenPair,
    delete_account,
    guest_start,
    login,
    logout,
    logout_all,
    sign_up,
    token_refresh,
)
from shazlo.core.exceptions import ApplicationError
from shazlo.users.graphql import Me
from shazlo.users.models import User
from shazlo.users.selectors import user_get_active


@strawberry.type
class AuthPayload:
    access_token: str
    refresh_token: str
    access_expires_at: datetime
    me: Me


@strawberry.input
class SignUpInput:
    email: str
    password: str
    terms_version: str
    privacy_version: str
    phone: str | None = None
    first_name: str = ""


@strawberry.input
class LoginInput:
    identifier: str  # an email or a phone number
    password: str


def _payload(user: User, tokens: TokenPair) -> AuthPayload:
    return AuthPayload(
        access_token=tokens.access_token,
        refresh_token=tokens.refresh_token,
        access_expires_at=tokens.access_expires_at,
        me=Me.from_user(user),
    )


async def _current_user(info: Info) -> User:
    """The signed-in user's row. A valid token can outlive the account (it lasts up to 15
    minutes), so a deleted or deactivated user is refused here."""
    claims = cast(GraphQLContext, info.context).auth.claims
    if claims is None:  # IsAuthenticated has already run; this keeps mypy honest
        raise InvalidToken("missing")
    user = await sync_to_async(user_get_active)(claims.user_id)
    if user is None:
        raise InvalidToken("invalid")
    return user


@strawberry.type
class AuthQuery:
    @strawberry.field(permission_classes=[IsAuthenticated])
    async def me(self, info: Info) -> Me:
        return Me.from_user(await _current_user(info))


@strawberry.type
class AuthMutation:
    @strawberry.mutation
    async def guest_start(self) -> AuthPayload:
        user, tokens = await sync_to_async(guest_start)()
        return _payload(user, tokens)

    @strawberry.mutation
    async def sign_up(self, info: Info, input: SignUpInput) -> AuthPayload:  # noqa: A002
        auth = cast(GraphQLContext, info.context).auth
        if auth.error is not None:
            # A bad token must not silently turn "upgrade my guest" into "make a new account"
            # and lose the guest's data; the app refreshes or logs in, then retries.
            raise auth.error
        guest_id = None
        if auth.claims is not None:
            if auth.claims.role != "guest":
                raise ApplicationError("You are already signed up", {"code": "already_signed_up"})
            guest_id = auth.claims.user_id  # only ever taken from the verified token

        user, tokens = await sync_to_async(sign_up)(
            email=input.email,
            password=input.password,
            terms_version=input.terms_version,
            privacy_version=input.privacy_version,
            phone=input.phone,
            first_name=input.first_name,
            guest_id=guest_id,
        )
        return _payload(user, tokens)

    @strawberry.mutation
    async def login(self, input: LoginInput) -> AuthPayload:  # noqa: A002
        user, tokens = await sync_to_async(login)(
            identifier=input.identifier, password=input.password
        )
        return _payload(user, tokens)

    @strawberry.mutation
    async def refresh_token(self, refresh_token: str) -> AuthPayload:
        user, tokens = await sync_to_async(token_refresh)(refresh_token)
        return _payload(user, tokens)

    @strawberry.mutation
    async def logout(self, refresh_token: str) -> bool:
        await sync_to_async(logout)(refresh_token)
        return True

    @strawberry.mutation(permission_classes=[IsAuthenticated])
    async def logout_all(self, info: Info) -> bool:
        await sync_to_async(logout_all)(await _current_user(info))
        return True

    @strawberry.mutation(permission_classes=[IsAuthenticated])
    async def account_delete(self, info: Info) -> bool:
        await sync_to_async(delete_account)(await _current_user(info))
        return True
