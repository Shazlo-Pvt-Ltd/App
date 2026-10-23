"""Strawberry permission classes. Put them on any field that needs a signed-in caller:

@strawberry.field(permission_classes=[IsAuthenticated])
def me(self, info: Info) -> Me: ...
"""

from typing import Any, cast

from strawberry.permission import BasePermission
from strawberry.types import Info

from shazlo.auth.context import GraphQLContext
from shazlo.auth.jwt import InvalidToken
from shazlo.core.exceptions import ApplicationError


class IsAuthenticated(BasePermission):
    """Any signed-in caller, guest or customer."""

    message = "Authentication required"

    def has_permission(self, source: Any, info: Info, **kwargs: Any) -> bool:
        auth = cast(GraphQLContext, info.context).auth
        if auth.error is not None:
            raise auth.error  # tells the app "expired" (refresh) or "invalid" (log in again)
        if auth.claims is None:
            raise InvalidToken("missing")
        return True


class IsCustomer(IsAuthenticated):
    """A signed-in customer. Guests may browse and swipe, but must sign up for closets,
    cart and checkout."""

    def has_permission(self, source: Any, info: Info, **kwargs: Any) -> bool:
        super().has_permission(source, info, **kwargs)
        claims = cast(GraphQLContext, info.context).auth.claims
        if claims is None or claims.role != "customer":
            raise ApplicationError("Sign up to use this feature", {"code": "signup_required"})
        return True
