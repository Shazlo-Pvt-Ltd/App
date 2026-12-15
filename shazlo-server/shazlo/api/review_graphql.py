"""reviewSubmit: the one review operation that needs both orders and reviews (B23).

It lives in the api layer because orders and reviews are siblings that may not import each other
(the import-linter contract in pyproject.toml): orders says whether the item was delivered to this
person, reviews stores the review.
"""

import uuid

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsCustomer
from shazlo.auth.rate_limits import enforce_per_uid
from shazlo.core.rate_limit import Rule
from shazlo.orders.selectors import reviewable_product
from shazlo.reviews.graphql import Review
from shazlo.reviews.services import review_submit
from shazlo.users.models import User

# A person writes a review now and then; ten an hour covers fixing typos.
REVIEW_WRITE_PER_USER = Rule("review_write_user", limit=10, window_seconds=3600)


def _submit(
    user: User, order_item_id: uuid.UUID, rating: int, body: str, photo_keys: list[str] | None
) -> Review:
    product_id = reviewable_product(user, order_item_id)
    review = review_submit(
        user,
        order_item_id=order_item_id,
        product_id=product_id,
        rating=rating,
        body=body,
        photo_keys=photo_keys,
    )
    return Review.from_model(review)


@strawberry.type
class ReviewMutation:
    @strawberry.mutation(permission_classes=[IsCustomer])
    async def review_submit(
        self,
        info: Info,
        order_item_id: uuid.UUID,
        rating: int,
        body: str = "",
        photo_keys: list[str] | None = None,
    ) -> Review:
        """Rate an item you received (1 to 5 stars) and say what you thought (optional, at most
        1,000 characters). Sending it again edits your review. It is shown once an admin has
        approved it, and an edit waits for approval again.

        photoKeys: up to 5 keys from reviewPhotoUploadUrl, uploaded, in the order to show them.
        Leave it out to keep the review's photos; an empty list removes them."""
        user = await current_user(info)
        await enforce_per_uid(REVIEW_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_submit)(user, order_item_id, rating, body, photo_keys)
