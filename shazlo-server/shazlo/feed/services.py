"""Feed writes: swipe_record."""

import enum
import uuid
from dataclasses import dataclass

from django.db import IntegrityError, transaction
from django.db.models import F

from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.selectors import product_get
from shazlo.core.exceptions import ApplicationError
from shazlo.feed.models import SwipeEvent, UserTasteCluster
from shazlo.feed.selectors import MAIN_CLUSTER, catalog_mean_embedding, taste_get
from shazlo.feed.taste import centered, taste_update
from shazlo.users.models import User, UserProfile

MAX_DWELL_MS = 3_600_000  # an hour: anything longer is a phone left on a table
MAX_POSITION = 1000


class SwipeResult(enum.Enum):
    RECORDED = "recorded"
    DUPLICATE = "duplicate"  # this client_event_id was already recorded; nothing changed
    UNKNOWN_PRODUCT = "unknown_product"  # missing or hidden


@dataclass(frozen=True)
class SwipeData:
    product_id: uuid.UUID
    action: SwipeEvent.Action
    client_event_id: uuid.UUID
    dwell_ms: int | None = None
    slate_id: uuid.UUID | None = None
    position: int | None = None


def swipe_record(user: User, data: SwipeData) -> SwipeResult:
    """Record one swipe and let it shape the person's taste.

    Sending the same `client_event_id` again changes nothing, so the app can retry safely.
    A product that is hidden or does not exist is ignored (it may have been withdrawn while
    the swipe waited in the app's offline queue), not treated as an error.
    """
    _validate(data)
    item = product_get(data.product_id)
    if item is None:
        return SwipeResult.UNKNOWN_PRODUCT
    with transaction.atomic():
        # Lock the person's profile first. It serialises their swipes, so two arriving
        # together cannot both read the same taste and overwrite each other's update, and
        # it is the row whose counters we change anyway.
        profile = UserProfile.objects.select_for_update().get(user=user)
        try:
            with (
                transaction.atomic()
            ):  # a savepoint, so the duplicate does not poison the outer one
                SwipeEvent.objects.create(
                    user=user,
                    product=item,
                    action=data.action,
                    dwell_ms=data.dwell_ms,
                    slate_id=data.slate_id,
                    position=data.position,
                    client_event_id=data.client_event_id,
                )
        except IntegrityError:
            return SwipeResult.DUPLICATE
        profile.total_swipes = F("total_swipes") + 1
        if data.action == SwipeEvent.Action.LIKE:
            profile.total_likes = F("total_likes") + 1
        profile.save(update_fields=["total_swipes", "total_likes", "updated_at"])
        _learn(user, item, data.action)
    return SwipeResult.RECORDED


def _learn(user: User, item: CatalogItem, action: str) -> None:
    """Move the person's taste by this swipe. Skipped if the product has no embedding yet."""
    embedding = (
        ProductEmbedding.objects.filter(pk=item.pk).values_list("embedding", flat=True).first()
    )
    mean = catalog_mean_embedding()
    if embedding is None or mean is None:
        return
    product = centered(embedding, mean)
    current = taste_get(user)
    taste, count = current if current is not None else (None, 0)
    updated = taste_update(taste, product, action, count) if product is not None else None
    if updated is None or updated == taste:
        return
    UserTasteCluster.objects.update_or_create(
        user=user,
        cluster_index=MAIN_CLUSTER,
        defaults={"centroid": list(updated), "updates_count": count + 1},
    )


def _validate(data: SwipeData) -> None:
    if data.dwell_ms is not None and not 0 <= data.dwell_ms <= MAX_DWELL_MS:
        raise ApplicationError(
            "Invalid dwell time", {"code": "validation_error", "field": "dwellMs"}
        )
    if data.position is not None and not 0 <= data.position <= MAX_POSITION:
        raise ApplicationError(
            "Invalid position", {"code": "validation_error", "field": "position"}
        )
