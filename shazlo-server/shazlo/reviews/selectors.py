"""Reading reviews: a product's approved ones, and a person's own (B23)."""

import base64
import uuid
from dataclasses import dataclass
from datetime import datetime

from django.db.models import Prefetch, Q

from shazlo.core.cursors import cursor_time
from shazlo.core.exceptions import ApplicationError
from shazlo.reviews.models import Review, ReviewPhoto
from shazlo.users.models import User

DEFAULT_PAGE = 20
MAX_PAGE = 50
# A review's photos in order, read for a whole page in one query.
PHOTOS_IN_ORDER = ReviewPhoto.objects.order_by("position")


@dataclass(frozen=True)
class Shown:
    """An approved review as anyone may see it: the author's first name only, and none once the
    author has deleted their account."""

    id: uuid.UUID
    rating: int
    body: str
    author_first_name: str | None
    approved_at: datetime
    cursor: str
    photo_keys: list[str]  # in order; signed into view links by the GraphQL layer


def _cursor(review: Review) -> str:
    assert review.approved_at is not None  # noqa: S101 - only approved reviews are paged
    return base64.urlsafe_b64encode(
        f"review|{review.approved_at.isoformat()}|{review.pk}".encode()
    ).decode()


def _after(cursor: str) -> Q:
    """Reviews after this cursor in the order shown: approved earlier, or at the same moment with a
    smaller id."""
    try:
        kind, when, review_id = base64.urlsafe_b64decode(cursor.encode()).decode().split("|")
        if kind != "review":
            raise ValueError(kind)
        approved_at, pk = cursor_time(when), uuid.UUID(review_id)
    except (ValueError, UnicodeDecodeError):
        raise ApplicationError(
            "Invalid cursor",
            {"code": "validation_error", "fields": {"cursor": "Not a valid cursor"}},
        ) from None
    return Q(approved_at__lt=approved_at) | Q(approved_at=approved_at, pk__lt=pk)


def product_reviews(
    product_id: uuid.UUID, *, cursor: str | None = None, limit: int | None = None
) -> list[Shown]:
    """A product's approved reviews, most recently approved first, one page at a time. Paged by
    (approval time, id), so a review approved while someone pages never shifts what they have not
    seen yet."""
    size = DEFAULT_PAGE if limit is None else limit
    if not 1 <= size <= MAX_PAGE:
        raise ApplicationError(
            "Invalid page size",
            {"code": "validation_error", "fields": {"limit": f"Use 1 to {MAX_PAGE}"}},
        )
    reviews = Review.objects.filter(product_id=product_id, status=Review.Status.APPROVED)
    if cursor:
        reviews = reviews.filter(_after(cursor))
    page = (
        reviews.select_related("author")
        .prefetch_related(Prefetch("photos", queryset=PHOTOS_IN_ORDER))
        .order_by("-approved_at", "-pk")[:size]
    )
    return [
        Shown(
            id=review.pk,
            rating=review.rating,
            body=review.body,
            # Account deletion blanks the first name (users.user_anonymise), so none shows then.
            author_first_name=review.author.first_name or None,
            approved_at=review.approved_at,  # type: ignore[arg-type]  # set while approved
            cursor=_cursor(review),
            photo_keys=photo_keys(review),
        )
        for review in page
    ]


def photo_keys(review: Review) -> list[str]:
    """The keys of a review fetched with its photos (PHOTOS_IN_ORDER), in order."""
    return [photo.key for photo in review.photos.all()]


def my_review(author: User, order_item_id: uuid.UUID) -> Review | None:
    """The author's own review of this order item, in any status, with its photos."""
    return (
        Review.objects.filter(author=author, order_item_id=order_item_id)
        .prefetch_related(Prefetch("photos", queryset=PHOTOS_IN_ORDER))
        .first()
    )
