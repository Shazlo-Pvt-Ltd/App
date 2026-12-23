"""Review photos (B23 checkpoint 2, docs/b23-reviews-plan.md).

1. `photo_upload_start`: Core picks the key, records it as this person's, and hands out a signed
   upload link fixed to that key, type and size. The app uploads straight to R2.
2. `photos_checked`, before the review's transaction (a call to R2 per photo, so no lock is held):
   each key is this person's and its file is in R2, as the link was signed for.
3. `photos_attach`, inside it, under the review's lock: the review's photos become exactly these.
4. `review_photos_sweep`, every hour: photos no review needs any more are first marked discarded
   under a lock (so none can be attached meanwhile), then their files and rows are deleted with no
   lock held. A delete R2 refuses is retried by the next run.

The app re-encodes each photo before uploading it, which drops its location data (decision 4);
Core does not open the files.
"""

import logging
import uuid
from collections.abc import Sequence
from datetime import datetime, timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.integrations import r2
from shazlo.integrations.r2 import PhotoStore, PhotoStoreUnavailable, Upload
from shazlo.reviews.models import MAX_PHOTOS, Review, ReviewPhoto
from shazlo.users.models import User

logger = logging.getLogger(__name__)

ALLOWED_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
MAX_PHOTO_BYTES = 5 * 1024 * 1024
UPLOAD_LINK_SECONDS = 10 * 60
VIEW_LINK_SECONDS = 60 * 60
UNUSED_KEPT_FOR = timedelta(days=1)  # an upload no review holds, or one an edit removed
REJECTED_KEPT_FOR = timedelta(days=30)  # after the decision, in case it is reconsidered
SWEEP_BATCH = 200


def _unavailable() -> ApplicationError:
    return ApplicationError(
        "Photos cannot be added right now", {"code": "photo_upload_unavailable"}
    )


def _not_found() -> ApplicationError:
    return ApplicationError(
        "A photo was not uploaded, or is not yours", {"code": "photo_not_found"}
    )


def _store() -> PhotoStore:
    try:
        return r2.photo_store()
    except PhotoStoreUnavailable:
        raise _unavailable() from None


def photo_upload_start(user: User, *, content_type: str, size_bytes: int) -> tuple[str, Upload]:
    """A signed upload link for one photo, valid for UPLOAD_LINK_SECONDS. Returns its key."""
    fields = {}
    if content_type not in ALLOWED_TYPES:
        fields["contentType"] = "Use a JPEG, PNG or WebP photo"
    if not 1 <= size_bytes <= MAX_PHOTO_BYTES:
        fields["sizeBytes"] = f"At most {MAX_PHOTO_BYTES // (1024 * 1024)} MB"
    if fields:
        raise ApplicationError("Check the photo", {"code": "validation_error", "fields": fields})
    store = _store()
    key = f"reviews/{uuid.uuid4().hex}.{ALLOWED_TYPES[content_type]}"
    upload = store.upload_link(
        key, content_type=content_type, size=size_bytes, seconds=UPLOAD_LINK_SECONDS
    )
    ReviewPhoto.objects.create(
        key=key, uploader=user, content_type=content_type, size_bytes=size_bytes
    )
    return key, upload


def photos_checked(author: User, keys: Sequence[str]) -> list[str]:
    """Check, before the review's transaction, that every key was handed to this person and that
    its file is in R2 with the size and type its link was signed for."""
    if len(keys) > MAX_PHOTOS or len(set(keys)) != len(keys):
        raise ApplicationError(
            "Check the photos",
            {
                "code": "validation_error",
                "fields": {"photoKeys": f"At most {MAX_PHOTOS} photos, each once"},
            },
        )
    if not keys:
        return []
    store = _store()
    photos = {
        photo.key: photo
        for photo in ReviewPhoto.objects.filter(
            key__in=keys, uploader=author, discarded_at__isnull=True
        )
    }
    for key in keys:
        photo = photos.get(key)
        if photo is None:
            raise _not_found()
        try:
            stored = store.stored(key)
        except PhotoStoreUnavailable:
            raise _unavailable() from None
        if (
            stored is None
            or stored.size != photo.size_bytes
            or stored.content_type != photo.content_type
        ):
            raise _not_found()
    return list(keys)


def photos_attach(review: Review, keys: Sequence[str]) -> bool:
    """Make the review's photos exactly these, in this order. The caller holds the review's row
    and has checked the keys (photos_checked). Returns whether anything changed."""
    current = list(review.photos.order_by("position").values_list("key", flat=True))
    if current == list(keys):
        return False
    wanted = list(
        ReviewPhoto.objects.select_for_update()
        .filter(key__in=keys, uploader=review.author_id, discarded_at__isnull=True)
        .filter(Q(review__isnull=True) | Q(review=review))
    )
    if len(wanted) != len(keys):  # discarded by the sweep, or now in another review
        raise _not_found()
    review.photos.update(review=None, position=None)  # first, so no place is taken twice
    by_key = {photo.key: photo for photo in wanted}
    for position, key in enumerate(keys):
        ReviewPhoto.objects.filter(pk=by_key[key].pk).update(review=review, position=position)
    return True


def photo_links(keys: Sequence[str]) -> list[str]:
    """Signed view links, valid for VIEW_LINK_SECONDS. None while R2 is switched off."""
    try:
        store = r2.photo_store()
    except PhotoStoreUnavailable:
        return []
    return [store.view_link(key, seconds=VIEW_LINK_SECONDS) for key in keys]


def review_photos_sweep(now: datetime | None = None) -> int:
    """Delete the photos no review needs any more. Returns how many files were deleted."""
    try:
        store = r2.photo_store()
    except PhotoStoreUnavailable:
        return 0  # with R2 off nothing can have been uploaded
    _discard(now or timezone.now())
    deleted = 0
    for photo in ReviewPhoto.objects.filter(discarded_at__isnull=False)[:SWEEP_BATCH]:
        try:
            store.delete(photo.key)
        except PhotoStoreUnavailable as error:
            logger.warning("review photo sweep stopped, R2 did not answer: %s", error)
            break
        photo.delete()
        deleted += 1
    return deleted


def _discard(now: datetime) -> None:
    """Mark for deletion, under locks: uploads no review holds after UNUSED_KEPT_FOR, photos of
    reviews rejected REJECTED_KEPT_FOR ago, and every photo of an author who deleted their
    account (decision 3). Rows another transaction holds are left for the next run."""
    with transaction.atomic():
        unused = list(
            ReviewPhoto.objects.select_for_update(skip_locked=True)
            .filter(
                review__isnull=True,
                discarded_at__isnull=True,
                created_at__lt=now - UNUSED_KEPT_FOR,
            )
            .values_list("pk", flat=True)[:SWEEP_BATCH]
        )
        ReviewPhoto.objects.filter(pk__in=unused).update(discarded_at=now)

        done_with = Q(status=Review.Status.REJECTED, decided_at__lt=now - REJECTED_KEPT_FOR) | Q(
            author__deleted_at__isnull=False
        )
        candidates = list(
            Review.objects.filter(done_with, photos__isnull=False)
            .values_list("pk", flat=True)
            .distinct()[:SWEEP_BATCH]
        )
        # The review's row first, then its photos: the order every review change takes.
        reviews = list(
            # of=self: the condition joins users, whose rows must not be locked too.
            Review.objects.select_for_update(skip_locked=True, of=("self",))
            .filter(pk__in=candidates)
            .filter(done_with)
            .values_list("pk", flat=True)
        )
        ReviewPhoto.objects.filter(review__in=reviews).update(
            review=None, position=None, discarded_at=now
        )
