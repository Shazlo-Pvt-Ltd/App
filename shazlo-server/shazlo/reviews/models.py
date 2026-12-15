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
MAX_PHOTOS = 5  # per review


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


class ReviewPhoto(BaseModel):
    """A photo a customer uploaded to R2 for a review (B23 checkpoint 2).

    A row is made when Core hands out the upload link, before the file exists, so the key is
    known to be this person's. It belongs to no review until a reviewSubmit attaches it. Only the
    key is stored here; the file is in the private bucket (shazlo/integrations/r2.py). The sweep
    in shazlo/reviews/photos.py deletes the files no review needs any more.
    """

    key = models.CharField(max_length=100, unique=True)  # reviews/<random>.<ext>, no personal data
    uploader = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="review_photos"
    )
    content_type = models.CharField(max_length=20)  # what the upload link was signed for
    size_bytes = models.PositiveIntegerField()
    review = models.ForeignKey(
        Review, null=True, blank=True, on_delete=models.CASCADE, related_name="photos"
    )
    position = models.PositiveSmallIntegerField(null=True, blank=True)  # 0 to 4, while attached
    # Marked for deletion by the sweep, under a lock, before its file is deleted (a call to R2 that
    # no lock is held across). A discarded photo can never be attached again.
    discarded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            # A photo is in a review at one place, or in none.
            models.CheckConstraint(
                condition=Q(review__isnull=True, position__isnull=True)
                # position__isnull too: in SQL NULL < 5 is unknown, which a CHECK lets through.
                | Q(review__isnull=False, position__isnull=False, position__lt=MAX_PHOTOS),
                name="review_photo_placed_only_while_attached",
            ),
            models.UniqueConstraint(
                fields=["review", "position"], name="review_photo_one_per_place"
            ),
            models.CheckConstraint(
                condition=Q(discarded_at__isnull=True) | Q(review__isnull=True),
                name="review_photo_discarded_only_when_detached",
            ),
        ]
        indexes = [
            # The sweep's question: uploads no review holds, oldest first.
            models.Index(
                fields=["created_at"],
                condition=Q(review__isnull=True),
                name="review_photo_unattached_idx",
            ),
        ]

    def __str__(self) -> str:
        return self.key
