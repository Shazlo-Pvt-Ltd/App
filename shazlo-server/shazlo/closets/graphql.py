"""Closet operations (docs/05-api-design.md section 3). All but the invite preview need a
signed-up customer: guests are asked to sign up first.

A member is shown with an id, first name and role only. The design draft said `user: Me!`,
but that carries email and phone, and joining a shared closet should not hand your phone
number to everyone in it.
"""

import enum
import uuid
from datetime import datetime

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsCustomer
from shazlo.auth.rate_limits import enforce_per_ip, enforce_per_uid
from shazlo.catalog.graphql import Product
from shazlo.closets.models import Closet as ClosetModel
from shazlo.closets.models import ClosetItem as ItemModel
from shazlo.closets.models import ClosetMember as MemberModel
from shazlo.closets.selectors import (
    ClosetPreview,
    closet_get,
    closet_preview,
    closets_get_many,
    closets_list,
)
from shazlo.closets.services import (
    closet_add_item,
    closet_create,
    closet_delete,
    closet_invite,
    closet_invite_revoke,
    closet_join,
    closet_leave,
    closet_remove_item,
    closet_rename,
)
from shazlo.core.exceptions import ApplicationError
from shazlo.core.rate_limit import Rule
from shazlo.users.models import User

CLOSET_WRITE_PER_USER = Rule("closet_write_user", limit=60, window_seconds=60)
# A token is unguessable; this stops someone trying anyway, or a loop in the app.
CLOSET_JOIN_PER_USER = Rule("closet_join_user", limit=10, window_seconds=60)
# The preview needs no sign-in (GraphQL and the website's REST route share this budget), so it
# is limited per address. Generous, because many phones share one address on a mobile network.
CLOSET_PREVIEW_PER_IP = Rule("closet_preview_ip", limit=60, window_seconds=60)


@strawberry.enum
class ClosetRole(enum.Enum):
    OWNER = MemberModel.Role.OWNER.value
    EDITOR = MemberModel.Role.EDITOR.value
    VIEWER = MemberModel.Role.VIEWER.value


@strawberry.enum
class ClosetInviteRole(enum.Enum):
    EDITOR = MemberModel.Role.EDITOR.value
    VIEWER = MemberModel.Role.VIEWER.value


@strawberry.type
class ClosetMember:
    id: uuid.UUID  # the person's id
    first_name: str
    role: ClosetRole


@strawberry.type
class ClosetPerson:
    id: uuid.UUID
    first_name: str


@strawberry.type
class ClosetEntry:
    product: Product
    added_by: ClosetPerson | None  # null if they have since deleted their account
    added_at: datetime

    @staticmethod
    def from_model(row: ItemModel, product: Product) -> "ClosetEntry":
        adder = row.added_by
        return ClosetEntry(
            product=product,
            added_by=(
                ClosetPerson(id=adder.pk, first_name=adder.first_name)
                if adder is not None and adder.deleted_at is None
                else None
            ),
            added_at=row.added_at,
        )


@strawberry.type
class Closet:
    id: uuid.UUID
    name: str
    members: list[ClosetMember]
    items: list[Product]  # newest first
    entries: list[ClosetEntry]  # the same items, with who added each and when
    item_count: int

    @staticmethod
    def from_model(closet: ClosetModel) -> "Closet":
        rows = list(closet.closet_items.all())
        # Built once and used by both lists: a full closet is 500 rows.
        items = [Product.from_item(row.product) for row in rows]
        return Closet(
            id=closet.pk,
            name=closet.name,
            members=[
                ClosetMember(id=m.user_id, first_name=m.user.first_name, role=ClosetRole(m.role))
                for m in closet.memberships.all()
            ],
            items=items,
            entries=[ClosetEntry.from_model(r, p) for r, p in zip(rows, items, strict=True)],
            item_count=len(items),
        )


@strawberry.type
class ClosetInvitePreview:
    closet_name: str
    item_count: int
    previews: list[str]  # up to four image urls
    inviter_first_name: str | None  # null if they have since deleted their account
    member_count: int
    role: ClosetInviteRole  # what joining makes you

    @staticmethod
    def from_preview(preview: ClosetPreview) -> "ClosetInvitePreview":
        return ClosetInvitePreview(
            closet_name=preview.name,
            item_count=preview.item_count,
            previews=preview.image_urls,
            inviter_first_name=preview.inviter_first_name,
            member_count=preview.member_count,
            role=ClosetInviteRole(preview.role),
        )


def _present(user: User, closet_id: uuid.UUID) -> Closet:
    closet = closet_get(user, closet_id)
    if closet is None:  # cannot happen right after a successful change; fail loudly if it does
        raise ApplicationError("Not found", {"code": "not_found"})
    return Closet.from_model(closet)


def _create(user: User, name: str) -> Closet:
    return _present(user, closet_create(user, name).pk)


def _rename(user: User, closet_id: uuid.UUID, name: str) -> Closet:
    closet_rename(user, closet_id, name)
    return _present(user, closet_id)


def _add_item(user: User, closet_ids: list[uuid.UUID], product_id: uuid.UUID) -> list[Closet]:
    closet_add_item(user, closet_ids, product_id)
    return [Closet.from_model(c) for c in closets_get_many(user, closet_ids)]


def _remove_item(user: User, closet_id: uuid.UUID, product_id: uuid.UUID) -> Closet:
    closet_remove_item(user, closet_id, product_id)
    return _present(user, closet_id)


def _join(user: User, token: str) -> Closet:
    return _present(user, closet_join(user, token))


def _preview(token: str) -> ClosetInvitePreview | None:
    found = closet_preview(token)
    return ClosetInvitePreview.from_preview(found) if found else None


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

    @strawberry.field
    async def closet_invite_preview(self, info: Info, token: str) -> ClosetInvitePreview | None:
        """What an invite link shows before joining; no sign-in needed. Null for a revoked,
        expired, used-up or unknown token alike. Shows no member's details beyond the inviter's
        first name."""
        await enforce_per_ip(info, CLOSET_PREVIEW_PER_IP)
        return await sync_to_async(_preview)(token)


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
    async def closet_invite(
        self, info: Info, closet_id: uuid.UUID, role: ClosetInviteRole = ClosetInviteRole.EDITOR
    ) -> str:
        """A share token for the closet, shown once, that makes people editors or viewers. The
        owner and editors may make one; viewers may not."""
        user = await current_user(info)
        await enforce_per_uid(CLOSET_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(closet_invite)(user, closet_id, MemberModel.Role(role.value))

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

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def closet_rename(self, info: Info, closet_id: uuid.UUID, name: str) -> Closet:
        """Give a closet a new name (1 to 80 characters, trimmed), which every member sees. The
        owner and editors may; viewers may not."""
        user = await current_user(info)
        await enforce_per_uid(CLOSET_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_rename)(user, closet_id, name)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def closet_delete(self, info: Info, closet_id: uuid.UUID) -> bool:
        """Delete a closet for every member, with its items and invite links. Owner only.
        Deleting one that is already gone, or that you are not in, does nothing."""
        user = await current_user(info)
        await enforce_per_uid(CLOSET_WRITE_PER_USER, str(user.pk))
        await sync_to_async(closet_delete)(user, closet_id)
        return True
