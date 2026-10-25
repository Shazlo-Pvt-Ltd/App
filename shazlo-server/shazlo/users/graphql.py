"""GraphQL types for users. The `me` query and the auth mutations live in auth/graphql.py,
because they need the permission classes and shazlo.users may not import shazlo.auth."""

from enum import Enum

import strawberry

from shazlo.users.models import User


@strawberry.enum
class Role(Enum):
    GUEST = "guest"
    CUSTOMER = "customer"


@strawberry.type
class Me:
    id: strawberry.ID
    role: Role
    email: str | None
    phone: str | None
    first_name: str

    @staticmethod
    def from_user(user: User) -> "Me":
        return Me(
            id=strawberry.ID(str(user.id)),
            role=Role.GUEST if user.is_guest else Role.CUSTOMER,
            email=user.email or None,  # guests have an empty email
            phone=user.phone,
            first_name=user.first_name,
        )
