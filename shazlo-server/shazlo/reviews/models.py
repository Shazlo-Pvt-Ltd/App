"""Reviews: a customer's rating and words about an item they received (B23).

See docs/b23-reviews-plan.md. One review per order item. A review is shown, and counted in the
product's rating (catalog.ProductRating), only while an admin has approved it; a new or edited
review waits as pending.
"""

from django.conf import settings
from django.db import models
from django.db.models import Q

from shazlo.core.models import BaseModel

MAX_BODY_LENGTH = 1000


class Review(BaseModel):
    class Status(models.TextChoices):
        PENDING = "pending"
        APPROVED = "approved"
        REJECTED = "rejected"

    author = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="reviews"
    )
    # Plain ids: reviews may not import orders, and a catalog row is hidden, never deleted.
    order_item_id = models.UUIDField(unique=True)  # one review per item bought
    product_id = models.UUIDField()
    rating = models.PositiveSmallIntegerField()
    body = models.CharField(max_length=MAX_BODY_LENGTH, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    approved_at = models.DateTimeField(null=True, blank=True)  # set exactly while approved
    decided_at = models.DateTimeField(null=True, blank=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reviews_decided",
    )

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(rating__gte=1) & Q(rating__lte=5), name="review_rating_1_to_5"
            ),
            models.CheckConstraint(
                condition=Q(status__in=["pending", "approved", "rejected"]),
                name="review_status_is_known",
            ),
            # Only approved reviews are listed and paged by approved_at, so it must be there
            # exactly then.
            models.CheckConstraint(
                condition=Q(status="approved", approved_at__isnull=False)
                | (~Q(status="approved") & Q(approved_at__isnull=True)),
                name="review_approved_at_only_while_approved",
            ),
        ]
        indexes = [
            # A product's reviews as shown: approved, most recently approved first.
            models.Index(
                fields=["product_id", "-approved_at", "-id"],
                condition=Q(status="approved"),
                name="review_product_approved_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.rating} stars for {self.product_id} ({self.status})"
