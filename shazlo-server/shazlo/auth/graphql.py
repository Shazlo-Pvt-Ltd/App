"""The `me` query and the account mutations: startSession, completeSignUp, accountDelete.

Signing in itself (guest, phone, Google) happens in Firebase on the phone. Core only checks
the Firebase token the phone sends with every request.

Resolvers are thin: they read who is calling from the context, apply the rate limit, call a
service, and shape the result. The services are synchronous (Django ORM), so each call goes
through sync_to_async. Rules and error codes live in auth/services.py and users/services.py.
"""

import enum

import strawberry
from asgiref.sync import sync_to_async
from django.conf import settings
from strawberry.types import Info

from shazlo.auth.context import context_of
from shazlo.auth.identity import InvalidToken
from shazlo.auth.permissions import IsAuthenticated
from shazlo.auth.rate_limits import (
    ACCOUNT_DELETE_PER_UID,
    COMPLETE_SIGN_UP_PER_UID,
    START_SESSION_PER_IP,
    START_SESSION_PER_UID,
    enforce_per_ip,
    enforce_per_uid,
)
from shazlo.auth.services import complete_sign_up, delete_account, start_session
from shazlo.users.graphql import Me
from shazlo.users.models import User
from shazlo.users.selectors import user_get_active


@strawberry.input
class CompleteSignUpInput:
    terms_version: str
    privacy_version: str
    first_name: str = ""


async def current_user(info: Info, *, strict: bool = False) -> User:
    """The signed-in user's row. Authentication itself is cheap (see session.py); this
    loads the row by primary key for resolvers that need it."""
    principal = await context_of(info).auth.principal(strict=strict)
    user = await sync_to_async(user_get_active)(principal.user_id)
    if user is None:
        raise InvalidToken("account_deleted")
    return user


@strawberry.enum
class SignInMethod(enum.Enum):
    GUEST = "anonymous"
    GOOGLE = "google.com"
    EMAIL_PASSWORD = "password"  # noqa: S105 (a Firebase provider name, not a secret)
    PHONE = "phone"


@strawberry.type
class PublicConfig:
    sign_in_methods: list[SignInMethod]


@strawberry.type
class AuthQuery:
    @strawberry.field
    def public_config(self) -> PublicConfig:
        """What the app may show before anyone is signed in. The sign-in methods come from the
        same setting the token check uses, so a method the app offers is one Core accepts and
        phone stays hidden until FIREBASE_ALLOWED_PROVIDERS includes it."""
        allowed = set(settings.FIREBASE_ALLOWED_PROVIDERS)
        return PublicConfig(sign_in_methods=[m for m in SignInMethod if m.value in allowed])

    @strawberry.field(permission_classes=[IsAuthenticated])
    async def me(self, info: Info) -> Me:
        return Me.from_user(await current_user(info))


@strawberry.type
class AuthMutation:
    @strawberry.mutation
    async def start_session(self, info: Info) -> Me:
        """Create the guest account the first time this person is seen, or return it.
        Safe to call again at every launch."""
        await enforce_per_ip(info, START_SESSION_PER_IP)  # before any token work
        identity = await context_of(info).auth.identity()
        await enforce_per_uid(START_SESSION_PER_UID, identity.uid)
        user = await sync_to_async(start_session)(identity)
        return Me.from_user(user)

    @strawberry.mutation
    async def complete_sign_up(self, info: Info, input: CompleteSignUpInput) -> Me:  # noqa: A002
        """Turn the signed-in guest into a customer. Needs a phone or Google sign-in made in
        the last few minutes; the phone or email on the account come from that sign-in."""
        principal = await context_of(info).auth.principal(strict=True)
        await enforce_per_uid(COMPLETE_SIGN_UP_PER_UID, principal.identity.uid)
        user = await sync_to_async(complete_sign_up)(
            principal.identity,
            principal.user_id,
            terms_version=input.terms_version,
            privacy_version=input.privacy_version,
            first_name=input.first_name,
        )
        return Me.froexplain graphm_user(user)

    @strawberry.mutation
    async def account_delete(self, info: Info) -> bool:
        """Delete the signed-in person's account. Needs a sign-in made in the last few
        minutes. The old token stops working at once."""
        principal = await context_of(info).auth.principal(strict=True)
        await enforce_per_uid(ACCOUNT_DELETE_PER_UID, principal.identity.uid)
        await sync_to_async(delete_account)(principal.identity, principal.user_id)
        return True
