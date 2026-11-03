"""Closet operations (docs/05-api-design.md section 3). All need a signed-up customer: guests
are asked to sign up first.

A member is shown with an id, first name and role only. The design draft said `user: Me!`,
but that carries email and phone, and joining a shared closet should not hand your phone
number to everyone in it.
"""

import enum
import uuid

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsCustomer
from shazlo.auth.rate_limits import enforce_per_uid
from shazlo.catalog.graphql import Product
from shazlo.closets.models import Closet as ClosetModel
from shazlo.closets.models import ClosetMember as MemberModel
from shazlo.closets.selectors import closet_get, closets_get_many, closets_list
from shazlo.closets.services import (
    closet_add_item,
    closet_create,
    closet_invite,
    closet_invite_revoke,
    closet_join,
    closet_leave,
    closet_remove_item,
)
from shazlo.core.exceptions import ApplicationError
from shazlo.core.rate_limit import Rule
from shazlo.users.models import User

CLOSET_WRITE_PER_USER = Rule("closet_write_user", limit=60, window_seconds=60)
# A token is unguessable; this stops someone trying anyway, or a loop in the app.
CLOSET_JOIN_PER_USER = Rule("closet_join_user", limit=10, window_seconds=60)


@strawberry.enum
class ClosetRole(enum.Enum):
    OWNER = MemberModel.Role.OWNER.value
    EDITOR = MemberModel.Role.EDITOR.value


@strawberry.type
class ClosetMember:
    id: uuid.UUID  # the person's id
    first_name: str
    role: ClosetRole


@strawberry.type
class Closet:
    id: uuid.UUID
    name: str
    members: list[ClosetMember]
    items: list[Product]  # newest first
    item_count: int

    @staticmethod
    def from_model(closet: ClosetModel) -> "Closet":
        items = [row.product for row in closet.closet_items.all()]
        return Closet(
            id=closet.pk,
            name=closet.name,
            members=[
                ClosetMember(id=m.user_id, first_name=m.user.first_name, role=ClosetRole(m.role))
                for m in closet.memberships.all()
            ],
            items=[Product.from_item(item) for item in items],
            item_count=len(items),
        )


def _present(user: User, closet_id: uuid.UUID) -> Closet:
    closet = closet_get(user, closet_id)
    if closet is None:  # cannot happen right after a successful change; fail loudly if it does
        raise ApplicationError("Not found", {"code": "not_found"})
    return Closet.from_model(closet)


def _create(user: User, name: str) -> Closet:
    return _present(user, closet_create(user, name).pk)


def _add_item(user: User, closet_ids: list[uuid.UUID], product_id: uuid.UUID) -> list[Closet]:
    closet_add_item(user, closet_ids, product_id)
    return [Closet.from_model(c) for c in closets_get_many(user, closet_ids)]


def _remove_item(user: User, closet_id: uuid.UUID, product_id: uuid.UUID) -> Closet:
    closet_remove_item(user, closet_id, product_id)
    return _present(user, closet_id)


def _join(user: User, token: str) -> Closet:
    return _present(user, closet_join(user, token))


@strawberry.type
class ClosetQuery:
    @strawberry.field(permission_classes=[IsCustomer])
    async def closets(self, info: Info) -> list[Closet]:
        user = await current_user(info)
        found = await sync_to_async(closets_list)(user)
        return await sync_to_async(lambda: [Closet.from_model(c) for c in found])()

    @strawberry.field(permission_classes=[IsCustomer])
    async def closet(self, info: Info, id: uuid.UUID) -> Closet | None:  # noqa: A002
        """One of your closets, or null if it does not exist or you are not in it."""
        user = await current_user(info)
        found = await sync_to_async(closet_get)(user, id)
        if found is None:
            return None
        return await sync_to_async(Closet.from_model)(found)


@strawberry.type
class ClosetMutation:
    @strawberry.mutation(permission_classes=[IsCustomer])
    async def closet_create(self, info: Info, name: str) -> Closet:
        user = await current_user(info)
        await enforce_per_uid(CLOSET_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_create)(user, name)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def closet_add_item(
        self, info: Info, closet_ids: list[uuid.UUID], product_id: uuid.UUID
    ) -> list[Closet]:
        """Put a product into several closets at once. All or nothing."""
        user = await current_user(info)
        await enforce_per_uid(CLOSET_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_add_item)(user, closet_ids, product_id)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def closet_remove_item(
        self, info: Info, closet_id: uuid.UUID, product_id: uuid.UUID
    ) -> Closet:
        user = await current_user(info)
        await enforce_per_uid(CLOSET_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_remove_item)(user, closet_id, product_id)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def closet_invite(self, info: Info, closet_id: uuid.UUID) -> str:
        """A share token for the closet, shown once. Any member may make one."""
        user = await current_user(info)
        await enforce_per_uid(CLOSET_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(closet_invite)(user, closet_id)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def closet_invite_revoke(self, info: Info, closet_id: uuid.UUID) -> bool:
        """Switch off every live invite of the closet. Owner only."""
        user = await current_user(info)
        await enforce_per_uid(CLOSET_WRITE_PER_USER, str(user.pk))
        await sync_to_async(closet_invite_revoke)(user, closet_id)
        return True

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def closet_join(self, info: Info, token: str) -> Closet:
        user = await current_user(info)
        await enforce_per_uid(CLOSET_JOIN_PER_USER, str(user.pk))
        return await sync_to_async(_join)(user, token)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def closet_leave(self, info: Info, closet_id: uuid.UUID) -> bool:
        """Leave a closet. The last person out deletes it."""
        user = await current_user(info)
        await enforce_per_uid(CLOSET_WRITE_PER_USER, str(user.pk))
        await sync_to_async(closet_leave)(user, closet_id)
        return True
