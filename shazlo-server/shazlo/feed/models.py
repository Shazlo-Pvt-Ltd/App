"""What people did in the feed (swipes) and what we learned from it (taste).

See docs/04-database-design.md tables 10 and 11.
"""

from django.conf import settings
from django.db import models
from django.db.models import Q
from pgvector.django import VectorField

from shazlo.catalog.models import EMBEDDING_DIMENSIONS, CatalogItem


class SwipeEvent(models.Model):
    """One thing a person did to a product. Append-only history; taste is derived from it."""

    class Action(models.TextChoices):
        LIKE = "like"
        DISLIKE = "dislike"
        SAVE = "save"
        CART = "cart"
        ORDER = "order"
        # Taken off the Liked list (likeRemove). Not a swipe: the app never sends it, it does not
        # count as one and it does not move taste (taste.py ignores actions it has no weight for).
        UNLIKE = "unlike"

    # bigint ids: this table grows by the most rows and nothing refers to a single row.
    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    product = models.ForeignKey(CatalogItem, on_delete=models.CASCADE, related_name="+")
    action = models.CharField(max_length=10, choices=Action)
    dwell_ms = models.PositiveIntegerField(null=True, blank=True)
    # Which slate (batch of 10) the product was shown in, and where in it.
    slate_id = models.UUIDField(null=True, blank=True)
    position = models.PositiveSmallIntegerField(null=True, blank=True)
    # The app's own id for this swipe, so a retry of the same request is recognised and ignored.
    # Empty for swipes Core records itself (an order).
    client_event_id = models.UUIDField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            # Per person, not global: one person replaying another's id must not hide a swipe.
            models.UniqueConstraint(
                fields=["user", "client_event_id"],
                condition=Q(client_event_id__isnull=False),
                name="swipe_unique_client_event",
            ),
        ]
        indexes = [
            models.Index(fields=["user", "-id"], name="swipe_user_recent_idx"),
            models.Index(fields=["product", "action"], name="swipe_product_action_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.user_id} {self.action} {self.product_id}"


class UserTasteCluster(models.Model):
    """A person's taste as a direction in the embedding space (see feed/taste.py).

    One cluster (index 0) for now; the table allows several per person later.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="taste_clusters"
    )
    cluster_index = models.PositiveSmallIntegerField(default=0)
    centroid = VectorField(dimensions=EMBEDDING_DIMENSIONS)
    weight = models.FloatField(default=1.0)
    updates_count = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "cluster_index"], name="taste_unique_user_cluster"
            ),
        ]

    def __str__(self) -> str:
        return f"taste {self.cluster_index} of {self.user_id}"
