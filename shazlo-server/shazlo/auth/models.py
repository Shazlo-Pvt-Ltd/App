from django.db import models

from shazlo.core.models import BaseModel
from shazlo.users.models import User


class RefreshToken(BaseModel):
    """One refresh token handed to an app install.

    Only the SHA-256 hash is stored, never the token itself, so a database leak does not
    hand out working sessions. Tokens are single use: refreshing marks the old one as used
    and issues a new one in the same family. Presenting a used token again means it was
    stolen, and the whole family is revoked (see auth.services).
    """

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="refresh_tokens")
    token_hash = models.CharField(max_length=64, unique=True)
    # All tokens that descend from one login share a family id.
    family_id = models.UUIDField(db_index=True)
    expires_at = models.DateTimeField(db_index=True)
    used_at = models.DateTimeField(null=True, blank=True)
    revoked_at = models.DateTimeField(null=True, blank=True)

    def __str__(self) -> str:
        return f"refresh token of {self.user_id}"
