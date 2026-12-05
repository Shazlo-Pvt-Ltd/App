"""Closets: named, shareable collections of products.

See docs/04-database-design.md tables 14 to 17. A closet has members: an owner and editors,
who all see and change the same items, and viewers, who only see them. People join through an
invite token, never by closet id.
"""

from django.conf import settings
from django.db import models
from django.db.models import Q

from shazlo.catalog.models import CatalogItem
from shazlo.core.models import BaseModel


class Closet(BaseModel):
    name = models.CharField(max_length=80)
    # SET_NULL: if the creator's row ever goes, the closet stays for the other members.
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )

    def __str__(self) -> str:
        return self.name


class ClosetMember(models.Model):
    class Role(models.TextChoices):
        OWNER = "owner"
        EDITOR = "editor"
        VIEWER = "viewer"  # sees the closet and can buy from it, but cannot change it

    closet = models.ForeignKey(Closet, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="closet_memberships"
    )
    role = models.CharField(max_length=10, choices=Role, default=Role.EDITOR)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["closet", "user"], name="closet_member_unique"),
        ]
        indexes = [models.Index(fields=["user"], name="closet_member_user_idx")]

    def __str__(self) -> str:
        return f"{self.user_id} in {self.closet_id} ({self.role})"


class ClosetItem(models.Model):
    closet = models.ForeignKey(Closet, on_delete=models.CASCADE, related_name="closet_items")
    product = models.ForeignKey(CatalogItem, on_delete=models.CASCADE, related_name="+")
    added_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    added_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["closet", "product"], name="closet_item_unique"),
        ]
        indexes = [models.Index(fields=["closet", "-added_at"], name="closet_item_recent_idx")]

    def __str__(self) -> str:
        return f"{self.product_id} in {self.closet_id}"


class ClosetInvite(models.Model):
    """A revocable, expiring, use-limited link into a closet.

    Only a SHA-256 hash of the token is stored. The token itself is shown once, when the invite
    is made, so a leaked database does not leak working invites.
    """

    closet = models.ForeignKey(Closet, on_delete=models.CASCADE, related_name="invites")
    token_hash = models.CharField(max_length=64, unique=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    max_uses = models.PositiveSmallIntegerField()
    uses = models.PositiveSmallIntegerField(default=0)
    revoked_at = models.DateTimeField(null=True, blank=True)
    # The role the link gives: editor or viewer, never owner.
    role = models.CharField(
        max_length=10, choices=ClosetMember.Role, default=ClosetMember.Role.EDITOR
    )

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(uses__lte=models.F("max_uses")), name="closet_invite_uses_within_max"
            ),
            models.CheckConstraint(
                condition=Q(role__in=[ClosetMember.Role.EDITOR, ClosetMember.Role.VIEWER]),
                name="closet_invite_role_not_owner",
            ),
        ]
        indexes = [models.Index(fields=["closet"], name="closet_invite_closet_idx")]

    def __str__(self) -> str:
        return f"invite to {self.closet_id}"  # never the token: only its hash is stored
