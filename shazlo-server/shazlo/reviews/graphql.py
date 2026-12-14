"""Reviews in GraphQL: a product's approved reviews and a person's own (B23).

Writing a review needs the orders app (was the item delivered to this person), so reviewSubmit is
in the api layer (shazlo/api/review_graphql.py).
"""

import datetime
import enum
import uuid

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsAuthenticated, IsCustomer
from shazlo.auth.rate_limits import enforce_per_ip
from shazlo.core.rate_limit import Rule
from shazlo.reviews import models
from shazlo.reviews.selectors import Shown, my_review, product_reviews

# Twenty people reading reviews at full speed behind one address (see FEED_PER_IP).
REVIEWS_READ_PER_IP = Rule("reviews_ip", limit=120, window_seconds=60)


@strawberry.enum
class ReviewStatus(enum.Enum):
    PENDING = "pending"  # waiting for an admin; not shown or counted yet
    APPROVED = "approved"
    REJECTED = "rejected"


@strawberry.type
class Review:
    """A review as its author sees it, in any status."""

    id: uuid.UUID
    order_item_id: uuid.UUID
    product_id: uuid.UUID
    rating: int
    body: str
    status: ReviewStatus
    created_at: datetime.datetime
    updated_at: datetime.datetime

    @staticmethod
    def from_model(review: models.Review) -> "Review":
        return Review(
            id=review.pk,
            order_item_id=review.order_item_id,
            product_id=review.product_id,
            rating=review.rating,
            body=review.body,
            status=ReviewStatus(review.status),
            created_at=review.created_at,
            updated_at=review.updated_at,
        )


@strawberry.type
class PublishedReview:
    """An approved review as anyone may see it."""

    id: uuid.UUID
    rating: int
    body: str
    author_first_name: str | None  # none once the author has deleted their account
    approved_at: datetime.datetime
    cursor: str  # pass the last one back to get the next page

    @staticmethod
    def from_view(shown: Shown) -> "PublishedReview":
        return PublishedReview(
            id=shown.id,
            rating=shown.rating,
            body=shown.body,
            author_first_name=shown.author_first_name,
            approved_at=shown.approved_at,
            cursor=shown.cursor,
        )


@strawberry.type
class ReviewQuery:
    @strawberry.field(permission_classes=[IsAuthenticated])
    async def product_reviews(
        self,
        info: Info,
        product_id: uuid.UUID,
        cursor: str | None = None,
        limit: int | None = None,
    ) -> list[PublishedReview]:
        """A product's approved reviews, most recently approved first, 20 a page by default (at
        most 50). Guests may read them."""
        await enforce_per_ip(info, REVIEWS_READ_PER_IP)
        page = await sync_to_async(product_reviews)(product_id, cursor=cursor, limit=limit)
        return [PublishedReview.from_view(shown) for shown in page]

    @strawberry.field(permission_classes=[IsCustomer])
    async def my_review(self, info: Info, order_item_id: uuid.UUID) -> Review | None:
        """Your review of this item, whatever its status, or null if you have not written one."""
        user = await current_user(info)
        review = await sync_to_async(my_review)(user, order_item_id)
        return Review.from_model(review) if review is not None else None
