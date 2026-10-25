"""Strawberry permission classes. Put them on any field that needs a signed-in caller:

@strawberry.field(permission_classes=[IsAuthenticated])
def me(self, info: Info) -> Me: ...

They are async because finding the caller means a (usually cached) lookup.
"""

from typing import Any

from strawberry.permission import BasePermission
from strawberry.types import Info

from shazlo.auth.context import context_of
from shazlo.core.exceptions import ApplicationError


class IsAuthenticated(BasePermission):
    """Any signed-in caller with a Core account, guest or customer."""

    message = "Authentication required"

    async def has_permission(self, source: Any, info: Info, **kwargs: Any) -> bool:
        await context_of(info).auth.principal()  # raises the reason the app should act on
        return True


class IsCustomer(IsAuthenticated):
    """A signed-up customer. Guests may browse and swipe, but must sign up for closets,
    cart and checkout."""

    async def has_permission(self, source: Any, info: Info, **kwargs: Any) -> bool:
        principal = await context_of(info).auth.principal()
        if principal.role != "customer":
            raise ApplicationError("Sign up to use this feature", {"code": "signup_required"})
        return True
