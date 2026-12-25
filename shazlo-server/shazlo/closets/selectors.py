"""Closet reads. Every one is scoped to closets the caller belongs to: a closet that does not
exist and a closet the caller is not in give the same answer (None or an empty list).

Members who deleted their account are left out of every list and count: the row stays (orders
and swipes refer to it) but the person is gone.
"""

import hashlib
import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from django.db.models import Prefetch, QuerySet
from django.utils import timezone

from shazlo.catalog.graphql import images_of
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.selectors import products_visible
from shazlo.closets.models import Closet, ClosetInvite, ClosetItem, ClosetMember
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import User

PREVIEW_IMAGES = 4


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def items_shown() -> QuerySet[ClosetItem]:
    """Newest first. A product that was withdrawn, or whose vendor may not sell right now, is not
    shown, as on every other screen; it is back once it may be sold again."""
    return ClosetItem.objects.filter(product__in=products_visible()).order_by("-added_at", "id")


def _closets() -> QuerySet[Closet]:
    return Closet.objects.prefetch_related(
        Prefetch(
            "memberships",
            queryset=ClosetMember.objects.filter(user__deleted_at__isnull=True)
            .select_related("user")
            .order_by("joined_at", "id"),
        ),
        Prefetch("closet_items", queryset=items_shown().select_related("product", "added_by")),
    )


def closets_list(user: User) -> list[Closet]:
    """The closets the user is in, newest first."""
    return list(_closets().filter(memberships__user=user).order_by("-created_at", "id"))


def closet_get(user: User, closet_id: uuid.UUID) -> Closet | None:
    return _closets().filter(pk=closet_id, memberships__user=user).first()


def closets_get_many(user: User, closet_ids: Sequence[uuid.UUID]) -> list[Closet]:
    """The user's closets among these ids, in the order asked, each once. A request naming one id
    two thousand times must not build that closet two thousand times."""
    wanted = list(dict.fromkeys(closet_ids))
    found = {c.pk: c for c in _closets().filter(pk__in=wanted, memberships__user=user)}
    return [found[i] for i in wanted if i in found]


def closet_products(
    user: User, closet_id: uuid.UUID, product_ids: Sequence[uuid.UUID]
) -> list[CatalogItem]:
    """These products, which must all be in a closet the user belongs to, in the order asked.

    Anything else (not a member, no such closet, a product that is not in it or no longer
    approved) is reported as not found, so nothing is revealed about closets of other people.
    A blocked vendor's product is returned although the closet hides it: the app may be showing
    an older copy, and the cart then says why it cannot be bought (vendorNotApproved).
    """
    if closet_get(user, closet_id) is None:
        raise ApplicationError("Not found", {"code": "not_found"})
    wanted = list(dict.fromkeys(product_ids))
    rows = ClosetItem.objects.filter(
        closet_id=closet_id, product_id__in=wanted, product__status=CatalogItem.Status.APPROVED
    ).select_related("product")
    by_id = {row.product_id: row.product for row in rows}
    if len(by_id) != len(wanted):
        raise ApplicationError("Not found", {"code": "not_found"})
    return [by_id[i] for i in wanted]


@dataclass(frozen=True)
class ClosetPreview:
    name: str
    item_count: int
    image_urls: list[str]
    # For "Asha invited you": None when the inviter gave no name or has deleted their account.
    inviter_first_name: str | None
    member_count: int
    role: str  # the role joining gives: ClosetMember.Role.EDITOR or VIEWER


def invite_is_usable(invite: ClosetInvite) -> bool:
    return (
        invite.revoked_at is None
        and invite.expires_at > timezone.now()
        and invite.uses < invite.max_uses
        and not _owner_is_gone(invite)
    )


def _owner_is_gone(invite: ClosetInvite) -> bool:
    """The link was made by the closet's owner, whose account no longer exists: no one is left
    who could revoke it, so it dies with the account. An editor's link lives on, since the owner
    can revoke it. When staff deleted the person's row there is no telling which they were."""
    if invite.created_by_id is None:
        return True
    return ClosetMember.objects.filter(
        closet_id=invite.closet_id,
        user_id=invite.created_by_id,
        role=ClosetMember.Role.OWNER,
        user__deleted_at__isnull=False,
    ).exists()


def closet_preview(token: str) -> ClosetPreview | None:
    """What a shared closet link shows before the app is installed. A revoked, expired, used-up
    or unknown token all look the same: None."""
    invite = (
        ClosetInvite.objects.select_related("closet", "created_by")
        .filter(token_hash=token_hash(token))
        .first()
    )
    if invite is None or not invite_is_usable(invite):
        return None
    items = list(items_shown().filter(closet=invite.closet).select_related("product"))
    urls: list[str] = []
    for row in items:
        images = images_of(row.product)
        if images:
            urls.append(images[0].url)
        if len(urls) == PREVIEW_IMAGES:
            break
    inviter = invite.created_by
    return ClosetPreview(
        name=invite.closet.name,
        item_count=len(items),
        image_urls=urls,
        # Account deletion blanks the name, so a deleted inviter is shown as no one, like one
        # who never gave a name.
        inviter_first_name=(inviter.first_name or None) if inviter else None,
        member_count=ClosetMember.objects.filter(
            closet=invite.closet, user__deleted_at__isnull=True
        ).count(),
        role=invite.role,
    )
