"""Closet writes: create, add and remove items, invite, join, leave.

Rules that differ from the old backend, on purpose:
- Only members can see or change a closet. The old API let anyone with a closet id do anything.
- Joining needs an invite token (revocable, expiring, limited uses), never a bare closet id.
- Adding an item does not train anyone's taste here. The app records a `save` swipe for the
  person who added it, once. The old code trained the model once per collaborator.
- Sizes are capped, so one closet cannot grow without limit.
"""

import secrets
import uuid
from collections.abc import Sequence
from datetime import timedelta

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from shazlo.catalog.selectors import product_get
from shazlo.closets.models import Closet, ClosetInvite, ClosetItem, ClosetMember
from shazlo.closets.selectors import invite_is_usable, token_hash
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import User

MAX_NAME_LENGTH = 80
MAX_CLOSETS_PER_USER = 50
MAX_ITEMS_PER_CLOSET = 500
MAX_MEMBERS = 20
MAX_ACTIVE_INVITES = 10
INVITE_LIFETIME = timedelta(days=14)
INVITE_MAX_USES = 20


def _not_found() -> ApplicationError:
    # The same answer for a closet that does not exist and one the caller is not in.
    return ApplicationError("Not found", {"code": "not_found"})


def _lock_member_closets(user: User, closet_ids: Sequence[uuid.UUID]) -> list[Closet]:
    """Lock these closets, all of which the user must belong to.

    Locked in id order, whatever order they were asked in, so two requests touching the same
    closets cannot wait on each other forever. Raises not_found if any is missing or not theirs.
    """
    ids = sorted(set(closet_ids))
    closets = list(
        Closet.objects.select_for_update(of=("self",))
        .filter(pk__in=ids, memberships__user=user)
        .order_by("pk")
    )
    if len(closets) != len(ids):
        raise _not_found()
    return closets


def _active_members(closet: Closet) -> int:
    return ClosetMember.objects.filter(closet=closet, user__deleted_at__isnull=True).count()


@transaction.atomic
def closet_create(user: User, name: str) -> Closet:
    cleaned = name.strip()
    if not cleaned or len(cleaned) > MAX_NAME_LENGTH:
        raise ApplicationError(
            "Invalid closet name",
            {
                "code": "validation_error",
                "fields": {"name": f"Use 1 to {MAX_NAME_LENGTH} characters"},
            },
        )
    # Lock the person's row so two requests cannot both pass the limit.
    User.objects.select_for_update().get(pk=user.pk)
    if ClosetMember.objects.filter(user=user).count() >= MAX_CLOSETS_PER_USER:
        raise ApplicationError(
            "You have reached the closet limit",
            {"code": "closet_limit", "max": MAX_CLOSETS_PER_USER},
        )
    closet = Closet.objects.create(name=cleaned, created_by=user)
    ClosetMember.objects.create(closet=closet, user=user, role=ClosetMember.Role.OWNER)
    return closet


@transaction.atomic
def closet_add_item(user: User, closet_ids: Sequence[uuid.UUID], product_id: uuid.UUID) -> None:
    """Put one product into several of the user's closets at once. Adding it again is fine.

    All or nothing: if any closet is not the user's, nothing is added.
    """
    ids = list(dict.fromkeys(closet_ids))
    if not ids or len(ids) > MAX_CLOSETS_PER_USER:
        raise ApplicationError(
            "Choose between 1 and 50 closets", {"code": "validation_error", "fields": {}}
        )
    product = product_get(product_id)
    if product is None:
        raise _not_found()
    for closet in _lock_member_closets(user, ids):
        if ClosetItem.objects.filter(closet=closet, product=product).exists():
            continue
        if ClosetItem.objects.filter(closet=closet).count() >= MAX_ITEMS_PER_CLOSET:
            raise ApplicationError(
                "This closet is full",
                {"code": "closet_full", "closetId": str(closet.pk), "max": MAX_ITEMS_PER_CLOSET},
            )
        ClosetItem.objects.create(closet=closet, product=product, added_by=user)


@transaction.atomic
def closet_remove_item(user: User, closet_id: uuid.UUID, product_id: uuid.UUID) -> None:
    """Take a product out of a closet. Removing one that is not there is fine, so a retry
    after a dropped connection succeeds."""
    (closet,) = _lock_member_closets(user, [closet_id])
    ClosetItem.objects.filter(closet=closet, product_id=product_id).delete()


@transaction.atomic
def closet_invite(user: User, closet_id: uuid.UUID) -> str:
    """Make a share token for the closet. Any member may. The token is returned once and only
    its hash is stored, so it cannot be looked up again."""
    (closet,) = _lock_member_closets(user, [closet_id])
    now = timezone.now()
    active = ClosetInvite.objects.filter(
        closet=closet, revoked_at__isnull=True, expires_at__gt=now, uses__lt=F("max_uses")
    ).count()
    if active >= MAX_ACTIVE_INVITES:
        raise ApplicationError(
            "Too many active invites; revoke some first",
            {"code": "too_many_invites", "max": MAX_ACTIVE_INVITES},
        )
    token = secrets.token_urlsafe(32)
    ClosetInvite.objects.create(
        closet=closet,
        token_hash=token_hash(token),
        created_by=user,
        expires_at=now + INVITE_LIFETIME,
        max_uses=INVITE_MAX_USES,
    )
    return token


@transaction.atomic
def closet_invite_revoke(user: User, closet_id: uuid.UUID) -> int:
    """Switch off every live invite of a closet. Only the owner may. Returns how many."""
    (closet,) = _lock_member_closets(user, [closet_id])
    if not ClosetMember.objects.filter(
        closet=closet, user=user, role=ClosetMember.Role.OWNER
    ).exists():
        raise ApplicationError("Only the owner can do this", {"code": "not_owner"})
    return ClosetInvite.objects.filter(closet=closet, revoked_at__isnull=True).update(
        revoked_at=timezone.now()
    )


@transaction.atomic
def closet_join(user: User, token: str) -> uuid.UUID:
    """Join a closet with an invite token. Returns the closet's id.

    A revoked, expired, used-up or unknown token all give the same not_found. Someone who is
    already in the closet gets it back without using up one of the invite's places.
    """
    candidate = ClosetInvite.objects.filter(token_hash=token_hash(token)).first()
    if candidate is None:
        raise _not_found()
    # Closet first, then the invite: the same order every closet change uses.
    closet = Closet.objects.select_for_update().get(pk=candidate.closet_id)
    invite = ClosetInvite.objects.select_for_update().get(pk=candidate.pk)
    if not invite_is_usable(invite):
        raise _not_found()
    if ClosetMember.objects.filter(closet=closet, user=user).exists():
        return closet.pk
    if _active_members(closet) >= MAX_MEMBERS:
        raise ApplicationError("This closet is full", {"code": "closet_full", "max": MAX_MEMBERS})
    User.objects.select_for_update().get(pk=user.pk)
    if ClosetMember.objects.filter(user=user).count() >= MAX_CLOSETS_PER_USER:
        raise ApplicationError(
            "You have reached the closet limit",
            {"code": "closet_limit", "max": MAX_CLOSETS_PER_USER},
        )
    ClosetMember.objects.create(closet=closet, user=user, role=ClosetMember.Role.EDITOR)
    ClosetInvite.objects.filter(pk=invite.pk).update(uses=F("uses") + 1)
    return closet.pk


@transaction.atomic
def closet_leave(user: User, closet_id: uuid.UUID) -> None:
    """Leave a closet. The last person out deletes it. If the owner leaves, the member who
    joined earliest becomes the owner. Leaving a closet you are not in does nothing, so a retry
    succeeds and nothing is revealed about other people's closets."""
    closet = (
        Closet.objects.select_for_update(of=("self",))
        .filter(pk=closet_id, memberships__user=user)
        .first()
    )
    if closet is None:
        return
    membership = ClosetMember.objects.get(closet=closet, user=user)
    was_owner = membership.role == ClosetMember.Role.OWNER
    membership.delete()
    remaining = ClosetMember.objects.filter(closet=closet, user__deleted_at__isnull=True).order_by(
        "joined_at", "id"
    )
    successor = remaining.first()
    if successor is None:
        closet.delete()  # items, invites and any members who deleted their account go with it
    elif was_owner:
        ClosetMember.objects.filter(pk=successor.pk).update(role=ClosetMember.Role.OWNER)
