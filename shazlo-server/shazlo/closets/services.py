"""Closet writes: create, rename, delete, add and remove items, invite, join, leave.

Rules that differ from the old backend, on purpose:
- Only members can see or change a closet. The old API let anyone with a closet id do anything.
- Joining needs an invite token (revocable, expiring, limited uses), never a bare closet id.
- Adding an item does not train anyone's taste here. The app records a `save` swipe for the
  person who added it, once. The old code trained the model once per collaborator.
- Sizes are capped, so one closet cannot grow without limit.
- A viewer sees the closet and may buy from it (closetAddToCart reads it) and leave it, but
  cannot change its items or invite anyone.
"""

import logging
import secrets
import uuid
from collections.abc import Sequence
from datetime import timedelta

from django.db import transaction
from django.db.models import Exists, F, OuterRef, Q, QuerySet
from django.utils import timezone

from shazlo.catalog.selectors import product_get
from shazlo.closets.models import Closet, ClosetInvite, ClosetItem, ClosetMember
from shazlo.closets.selectors import invite_is_usable, items_shown, token_hash
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import User

logger = logging.getLogger(__name__)

MAX_NAME_LENGTH = 80
MAX_CLOSETS_PER_USER = 50
MAX_ITEMS_PER_CLOSET = 500
MAX_MEMBERS = 20
MAX_ACTIVE_INVITES = 10
INVITE_LIFETIME = timedelta(days=14)
INVITE_MAX_USES = 20
# The ownership sweep settles at most this many closets per run; a backlog takes several runs.
OWNERSHIP_BATCH = 100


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


def _lock_editable_closets(user: User, closet_ids: Sequence[uuid.UUID]) -> list[Closet]:
    """Like _lock_member_closets, and the user must also be allowed to change every one of them.

    A viewer gets closet_read_only rather than not_found: they can already see the closet, so
    nothing is revealed by saying why the change is refused.
    """
    closets = _lock_member_closets(user, closet_ids)
    if ClosetMember.objects.filter(
        closet__in=closets, user=user, role=ClosetMember.Role.VIEWER
    ).exists():
        raise ApplicationError("You can only view this closet", {"code": "closet_read_only"})
    return closets


def _require_owner(closet: Closet, user: User) -> None:
    if not ClosetMember.objects.filter(
        closet=closet, user=user, role=ClosetMember.Role.OWNER
    ).exists():
        raise ApplicationError("Only the owner can do this", {"code": "not_owner"})


def _clean_name(name: str) -> str:
    cleaned = name.strip()
    if not cleaned or len(cleaned) > MAX_NAME_LENGTH:
        raise ApplicationError(
            "Invalid closet name",
            {
                "code": "validation_error",
                "fields": {"name": f"Use 1 to {MAX_NAME_LENGTH} characters"},
            },
        )
    return cleaned


def _active_members(closet: Closet) -> QuerySet[ClosetMember]:
    """Members whose account still exists."""
    return ClosetMember.objects.filter(closet=closet, user__deleted_at__isnull=True)


@transaction.atomic
def closet_create(user: User, name: str) -> Closet:
    cleaned = _clean_name(name)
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
def closet_rename(user: User, closet_id: uuid.UUID, name: str) -> None:
    """Give a closet a new name, which every member sees. The owner and editors may; viewers
    may not."""
    cleaned = _clean_name(name)
    (closet,) = _lock_editable_closets(user, [closet_id])
    closet.name = cleaned
    closet.save(update_fields=["name", "updated_at"])


@transaction.atomic
def closet_delete(user: User, closet_id: uuid.UUID) -> None:
    """Delete a closet for every member, with its items and invite links. Only the owner may.
    Deleting one that is already gone, or that you are not in, does nothing, as leaving does: a
    retry after a lost answer succeeds, and nothing is revealed about other people's closets."""
    closet = (
        Closet.objects.select_for_update(of=("self",))
        .filter(pk=closet_id, memberships__user=user)
        .first()
    )
    if closet is None:
        return
    _require_owner(closet, user)
    closet.delete()  # members, items and invites go with it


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
    for closet in _lock_editable_closets(user, ids):
        if ClosetItem.objects.filter(closet=closet, product=product).exists():
            continue
        # Only what is shown counts: nobody can see or remove the rest to make room.
        if items_shown().filter(closet=closet).count() >= MAX_ITEMS_PER_CLOSET:
            raise ApplicationError(
                "This closet is full",
                {"code": "closet_full", "closetId": str(closet.pk), "max": MAX_ITEMS_PER_CLOSET},
            )
        ClosetItem.objects.create(closet=closet, product=product, added_by=user)


@transaction.atomic
def closet_remove_item(user: User, closet_id: uuid.UUID, product_id: uuid.UUID) -> None:
    """Take a product out of a closet. Removing one that is not there is fine, so a retry
    after a dropped connection succeeds."""
    (closet,) = _lock_editable_closets(user, [closet_id])
    ClosetItem.objects.filter(closet=closet, product_id=product_id).delete()


@transaction.atomic
def closet_invite(
    user: User, closet_id: uuid.UUID, role: ClosetMember.Role = ClosetMember.Role.EDITOR
) -> str:
    """Make a share token that lets people join as `role` (editor or viewer). The owner and
    editors may; viewers may not. The token is returned once and only its hash is stored, so it
    cannot be looked up again."""
    if role == ClosetMember.Role.OWNER:
        raise ApplicationError(
            "An invite makes editors or viewers",
            {"code": "validation_error", "fields": {"role": "Use EDITOR or VIEWER"}},
        )
    (closet,) = _lock_editable_closets(user, [closet_id])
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
        role=role,
    )
    return token


@transaction.atomic
def closet_invite_revoke(user: User, closet_id: uuid.UUID) -> int:
    """Switch off every live invite of a closet. Only the owner may. Returns how many."""
    (closet,) = _lock_member_closets(user, [closet_id])
    _require_owner(closet, user)
    return ClosetInvite.objects.filter(closet=closet, revoked_at__isnull=True).update(
        revoked_at=timezone.now()
    )


@transaction.atomic
def closet_join(user: User, token: str) -> uuid.UUID:
    """Join a closet with an invite token, in the role the invite gives. Returns the closet's id.

    A revoked, expired, used-up or unknown token all give the same not_found. Someone who is
    already in the closet gets it back without using up one of the invite's places, except a
    viewer opening an editor invite: they become an editor, which uses a place.
    """
    candidate = ClosetInvite.objects.filter(token_hash=token_hash(token)).first()
    if candidate is None:
        raise _not_found()
    # Closet first, then the invite: the same order every closet change uses.
    closet = Closet.objects.select_for_update().filter(pk=candidate.closet_id).first()
    if closet is None:  # deleted after the invite was found; its invites went with it
        raise _not_found()
    invite = ClosetInvite.objects.select_for_update().get(pk=candidate.pk)
    if not invite_is_usable(invite):
        raise _not_found()
    existing = ClosetMember.objects.filter(closet=closet, user=user).first()
    if existing is not None:
        if existing.role == ClosetMember.Role.VIEWER and invite.role == ClosetMember.Role.EDITOR:
            ClosetMember.objects.filter(pk=existing.pk).update(role=ClosetMember.Role.EDITOR)
            ClosetInvite.objects.filter(pk=invite.pk).update(uses=F("uses") + 1)
        return closet.pk
    if _active_members(closet).count() >= MAX_MEMBERS:
        raise ApplicationError("This closet is full", {"code": "closet_full", "max": MAX_MEMBERS})
    User.objects.select_for_update().get(pk=user.pk)
    if ClosetMember.objects.filter(user=user).count() >= MAX_CLOSETS_PER_USER:
        raise ApplicationError(
            "You have reached the closet limit",
            {"code": "closet_limit", "max": MAX_CLOSETS_PER_USER},
        )
    ClosetMember.objects.create(closet=closet, user=user, role=invite.role)
    ClosetInvite.objects.filter(pk=invite.pk).update(uses=F("uses") + 1)
    return closet.pk


@transaction.atomic
def closet_leave(user: User, closet_id: uuid.UUID) -> None:
    """Leave a closet. The last person out deletes it. If the owner leaves, the editor who
    joined earliest becomes the owner; a viewer never does, so if only viewers are left the
    closet has no owner, its links are revoked and it stays as it is, read-only. Leaving a
    closet you are not in does nothing, so a retry succeeds and nothing is revealed about other
    people's closets."""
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
    if was_owner or not _active_members(closet).exists():
        _pass_on(closet)


def _pass_on(closet: Closet) -> None:
    """The closet has just lost its owner, or its last member. The caller has locked it.

    No one left: it is deleted. Otherwise the editor who joined earliest becomes the owner. If
    only viewers are left it has no owner, and every link is revoked: only an owner may revoke
    one, and an edit link still going round would make editors in a closet that nobody could
    lock down again.
    """
    remaining = _active_members(closet).order_by("joined_at", "id")
    if not remaining.exists():
        closet.delete()  # items, invites and any members who deleted their account go with it
        return
    successor = remaining.filter(role=ClosetMember.Role.EDITOR).first()
    if successor is not None:
        ClosetMember.objects.filter(pk=successor.pk).update(role=ClosetMember.Role.OWNER)
    else:
        ClosetInvite.objects.filter(closet=closet, revoked_at__isnull=True).update(
            revoked_at=timezone.now()
        )


def _unsettled_closets() -> QuerySet[Closet]:
    """Closets with no owner whose account exists, and something still to do about it. A closet of
    viewers only, with its links already revoked, is as settled as it can be."""
    members = ClosetMember.objects.filter(closet=OuterRef("pk"), user__deleted_at__isnull=True)
    links = ClosetInvite.objects.filter(closet=OuterRef("pk"), revoked_at__isnull=True)
    return Closet.objects.filter(~Exists(members.filter(role=ClosetMember.Role.OWNER))).filter(
        Exists(members.filter(role=ClosetMember.Role.EDITOR)) | ~Exists(members) | Exists(links)
    )


def closets_settle_ownership() -> int:
    """The sweep: pass on closets whose owner's account is gone, as if the owner had left.

    Account deletion cannot do it (users sits below closets), and staff deleting a user in the
    admin takes the membership away with no code of ours running. The owner's own links are dead
    from the moment the account goes (invite_is_usable); here they are revoked for the record.
    Returns how many closets changed.
    """
    due = list(_unsettled_closets().order_by("pk").values_list("pk", flat=True)[:OWNERSHIP_BATCH])
    settled = 0
    for closet_id in due:
        try:
            settled += _settle_ownership(closet_id)
        except Exception:
            # One that cannot be settled must not stop the others behind it.
            logger.exception("could not pass on closet %s", closet_id)
    return settled


@transaction.atomic
def _settle_ownership(closet_id: uuid.UUID) -> bool:
    closet = Closet.objects.select_for_update().filter(pk=closet_id).first()
    # Looked at again now that it is locked: someone may have settled, left or deleted it.
    if closet is None or not _unsettled_closets().filter(pk=closet_id).exists():
        return False
    gone = ClosetMember.objects.filter(closet=closet, role=ClosetMember.Role.OWNER)
    ClosetInvite.objects.filter(
        Q(created_by__isnull=True) | Q(created_by__in=gone.values("user")),
        closet=closet,
        revoked_at__isnull=True,
    ).update(revoked_at=timezone.now())
    gone.delete()
    _pass_on(closet)
    return True
