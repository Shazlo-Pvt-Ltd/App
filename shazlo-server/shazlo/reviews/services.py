"""Writing reviews: submit or edit one, and an admin's decision (B23, docs/b23-reviews-plan.md).

Who may review an item (it must be theirs and delivered) needs the orders app, which this app may
not import, so the api layer checks it (shazlo/api/review_graphql.py) and passes the product here.

Every change locks the review's row first and the product's rating row after it
(catalog.services.product_rating_change), so the rating always counts each approved review once,
whatever runs at the same time.
"""

import uuid

from django.db import IntegrityError, transaction
from django.utils import timezone

from shazlo.catalog.services import product_rating_change
from shazlo.core.exceptions import ApplicationError
from shazlo.reviews.models import MAX_BODY_LENGTH, Review
from shazlo.users.models import User


def _validated(rating: int, body: str) -> str:
    fields = {}
    if not 1 <= rating <= 5:
        fields["rating"] = "Choose 1 to 5 stars"
    body = body.strip()
    if len(body) > MAX_BODY_LENGTH:
        fields["body"] = f"At most {MAX_BODY_LENGTH} characters"
    if "\x00" in body:
        fields["body"] = "Remove the invisible characters"
    if fields:
        raise ApplicationError("Check the review", {"code": "validation_error", "fields": fields})
    return body


def review_submit(
    author: User, *, order_item_id: uuid.UUID, product_id: uuid.UUID, rating: int, body: str
) -> Review:
    """Create the author's review of this order item, or edit it. An edit goes back to pending
    (and leaves the product's rating until it is approved again); sending the same rating and
    text again changes nothing. The caller has checked the item is the author's and delivered."""
    body = _validated(rating, body)
    with transaction.atomic():
        review = Review.objects.select_for_update().filter(order_item_id=order_item_id).first()
        if review is None:
            try:
                with transaction.atomic():  # a savepoint: a twin request may have just created it
                    return Review.objects.create(
                        author=author,
                        order_item_id=order_item_id,
                        product_id=product_id,
                        rating=rating,
                        body=body,
                    )
            except IntegrityError:
                review = Review.objects.select_for_update().get(order_item_id=order_item_id)
        if review.author_id != author.pk:
            raise ApplicationError("Not found", {"code": "not_found"})
        if (review.rating, review.body) == (rating, body):
            return review
        if review.status == Review.Status.APPROVED:
            product_rating_change(review.product_id, removed=review.rating)
        review.rating, review.body = rating, body
        review.status = Review.Status.PENDING
        review.approved_at = review.decided_at = None
        review.decided_by = None
        review.save()
        return review


def review_decide(review_id: uuid.UUID, *, approve: bool, by: User) -> Review:
    """An admin approves or rejects a review. Deciding the same way again changes nothing."""
    target = Review.Status.APPROVED if approve else Review.Status.REJECTED
    now = timezone.now()
    with transaction.atomic():
        review = Review.objects.select_for_update().get(pk=review_id)
        if review.status == target:
            return review
        if approve:
            product_rating_change(review.product_id, added=review.rating)
            review.approved_at = now
        else:
            if review.status == Review.Status.APPROVED:
                product_rating_change(review.product_id, removed=review.rating)
            review.approved_at = None
        review.status = target
        review.decided_at, review.decided_by = now, by
        review.save()
        return review
