"""What a GraphQL resolver knows about the caller.

The context is built for every request but does no work: it only keeps the token. Checking
it happens the first time a protected field asks, and the answer is remembered for the rest
of the request. So public fields cost nothing and keep working when the app sends an expired
or garbage token; the token is only judged when a protected field uses it (see
permissions.py).
"""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, TypeVar, cast

from django.http import HttpRequest, HttpResponse
from strawberry.types import Info

from shazlo.auth.identity import InvalidToken, VerifiedIdentity
from shazlo.auth.session import Principal, resolve_principal, verify_identity

T = TypeVar("T")


class AuthContext:
    """Checks the token at most once per request, even when several fields ask at the same
    moment (GraphQL runs the fields of a query concurrently): the first asker starts the
    check and the others wait for the same answer, success or failure."""

    def __init__(self, token: str | None, error: InvalidToken | None = None) -> None:
        self._token = token
        self._error = error  # the Authorization header was malformed
        self._checks: dict[tuple[str, bool], asyncio.Future[Any]] = {}

    def _checked_token(self) -> str:
        if self._error is not None:
            raise self._error
        if self._token is None:
            raise InvalidToken("missing")
        return self._token

    async def _once(self, key: tuple[str, bool], check: Callable[[], Awaitable[T]]) -> T:
        future = self._checks.get(key)
        if future is None:
            future = asyncio.ensure_future(check())
            # If the client hangs up, nobody is left to await a check that then fails, and
            # asyncio would log that as an error. Those still waiting get the failure as before.
            future.add_done_callback(lambda done: done.cancelled() or done.exception())
            self._checks[key] = future
        # shield: one field being cancelled must not cancel the check the others wait on
        return cast(T, await asyncio.shield(future))

    async def identity(self, *, strict: bool = False) -> VerifiedIdentity:
        """Who the token proves. Needs no Core user (used by startSession)."""

        async def check() -> VerifiedIdentity:
            return await verify_identity(self._checked_token(), strict=strict)

        return await self._once(("identity", strict), check)

    async def principal(self, *, strict: bool = False) -> Principal:
        """The Core user behind the token. `strict` is for sensitive operations."""

        async def check() -> Principal:
            return await resolve_principal(self._checked_token(), strict=strict)

        return await self._once(("principal", strict), check)


@dataclass(frozen=True)
class GraphQLContext:
    # Same two fields as Strawberry's own Django context, plus who is calling.
    request: HttpRequest
    response: HttpResponse
    auth: AuthContext
    # Per-request batch loaders (see `request_loader`), keyed by name. They live and die with
    # the request, so nothing one person loads is ever served to another.
    loaders: dict[str, Any] = field(default_factory=dict)


def context_of(info: Info) -> GraphQLContext:
    return cast(GraphQLContext, info.context)


def request_loader[Loader](info: Info, name: str, make: Callable[[], Loader]) -> Loader:
    """The request's loader called `name`, made on first use. A loader batches what the fields
    of one response ask for (for example every variant's stock in a feed) into one query."""
    loaders = context_of(info).loaders
    if name not in loaders:
        loaders[name] = make()
    return cast(Loader, loaders[name])


def authenticate_header(authorization: str | None) -> AuthContext:
    """Turn an `Authorization: Bearer <token>` header into an AuthContext. Never raises and
    does no checking: a missing or malformed header is remembered and reported only when a
    protected field asks."""
    if not authorization:
        return AuthContext(token=None)
    scheme, _, token = authorization.partition(" ")
    token = token.strip()
    if scheme.lower() != "bearer" or not token:
        return AuthContext(token=None, error=InvalidToken("invalid"))
    return AuthContext(token=token)
