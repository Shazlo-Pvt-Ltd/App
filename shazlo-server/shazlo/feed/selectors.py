"""Feed reads: a person's taste, their Liked list and the catalog's average embedding."""

import base64
import time
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

from django.db.models import Aggregate, Exists, OuterRef, QuerySet
from pgvector.django import CosineDistance, VectorField

from shazlo.catalog.models import EMBEDDING_DIMENSIONS, CatalogItem, ProductEmbedding
from shazlo.catalog.selectors import ProductFilters, product_list, products_visible
from shazlo.core.exceptions import ApplicationError
from shazlo.feed.models import SwipeEvent, UserTasteCluster
from shazlo.feed.taste import Vector
from shazlo.users.models import User, UserProfile

MAIN_CLUSTER = 0
POOL_SIZE = 60  # nearest candidates fetched and re-ranked to fill a slate of 10
EXPLORE_POOL = 20  # nearest candidates from outside the strongest category, for the "3 others"
DEFAULT_LIKED_PAGE = 20
MAX_LIKED_PAGE = 50
MEAN_SECONDS = 60  # how long a process remembers the catalog's average embedding


class VectorAvg(Aggregate):
    """AVG over a vector column (pgvector supports it; its Django package has no wrapper)."""

    function = "AVG"
    name = "VectorAvg"
    output_field = VectorField(dimensions=EMBEDDING_DIMENSIONS)


def swipe_client_ids_recorded(user: User, client_event_ids: Sequence[uuid.UUID]) -> set[uuid.UUID]:
    """Which of these client event ids this person's swipes already carry (one query)."""
    found = SwipeEvent.objects.filter(user=user, client_event_id__in=client_event_ids)
    return {event_id for event_id in found.values_list("client_event_id", flat=True) if event_id}


@dataclass(frozen=True)
class Liked:
    product: CatalogItem
    liked_at: datetime
    cursor: str  # pass it back to get the likes after this one


def _liked_cursor(event_id: int) -> str:
    return base64.urlsafe_b64encode(f"like|{event_id}".encode()).decode()


def _parse_liked_cursor(cursor: str) -> int:
    try:
        kind, event_id = base64.urlsafe_b64decode(cursor.encode()).decode().split("|")
        if kind != "like":
            raise ValueError(kind)
        return int(event_id)
    except (ValueError, UnicodeDecodeError):
        raise ApplicationError(
            "Invalid cursor",
            {"code": "validation_error", "fields": {"cursor": "Not a valid cursor"}},
        ) from None


def liked_products(
    user: User, *, cursor: str | None = None, limit: int | None = None
) -> list[Liked]:
    """The person's Liked list: products whose latest action by them is a like, most recently
    liked first, one page at a time.

    "Latest" matters: a like taken back (likeRemove) or followed by another action leaves the
    list, and a product liked again comes back once, at its newest like. Only products a shopper
    may see are listed; a sold-out one stays (its sizes show as sold out). Paged by the like's
    own id, so a like recorded while someone pages never shifts what they have not seen yet.
    """
    size = DEFAULT_LIKED_PAGE if limit is None else limit
    if not 1 <= size <= MAX_LIKED_PAGE:
        raise ApplicationError(
            "Invalid page size",
            {"code": "validation_error", "fields": {"limit": f"Use 1 to {MAX_LIKED_PAGE}"}},
        )
    later = SwipeEvent.objects.filter(user=user, product=OuterRef("product"), pk__gt=OuterRef("pk"))
    likes = (
        SwipeEvent.objects.filter(user=user, action=SwipeEvent.Action.LIKE)
        .filter(~Exists(later), product__in=products_visible())
        .select_related("product")
    )
    if cursor:
        likes = likes.filter(pk__lt=_parse_liked_cursor(cursor))
    return [
        Liked(product=like.product, liked_at=like.created_at, cursor=_liked_cursor(like.pk))
        for like in likes.order_by("-pk")[:size]
    ]


def taste_get(user: User) -> tuple[Vector, int] | None:
    """The person's taste vector and how many swipes shaped it, or None if they have none yet."""
    cluster = UserTasteCluster.objects.filter(user=user, cluster_index=MAIN_CLUSTER).first()
    if cluster is None:
        return None
    return _as_vector(cluster.centroid), cluster.updates_count


def candidates_nearest(
    user: User,
    filters: ProductFilters,
    taste: Vector,
    limit: int = POOL_SIZE,
    exclude_category: str | None = None,
) -> list[CatalogItem]:
    """The `limit` unseen products closest to the taste (by cosine), best first.

    Taste lives in "centred" space but the stored embeddings are raw. Because every embedding
    has length 1, the raw ordering equals the centred ordering up to each product's distance
    from the catalog mean, so this is a good shortlist; `feed_get` re-ranks it exactly.
    """
    items = _unseen(user, filters)
    if exclude_category:
        items = items.exclude(category_slug=exclude_category)
    return list(
        items.select_related("embedding")
        .annotate(distance=CosineDistance("embedding__embedding", list(taste)))
        .order_by("distance", "id")[:limit]
    )


def candidates_random(
    user: User, filters: ProductFilters, limit: int = POOL_SIZE
) -> list[CatalogItem]:
    """A random sample of unseen products, for someone with no taste yet."""
    return list(_unseen(user, filters).order_by("?")[:limit])


def _unseen(user: User, filters: ProductFilters) -> QuerySet[CatalogItem]:
    """Feed-eligible products matching the filters that the person has not swiped on since they
    last chose "Start swiping again" (or ever, if they never did)."""
    swiped = SwipeEvent.objects.filter(user=user, product=OuterRef("pk"))
    restarted_after = (
        UserProfile.objects.filter(user=user)
        .values_list("feed_restart_after_swipe_id", flat=True)
        .first()
    )
    if restarted_after is not None:
        swiped = swiped.filter(pk__gt=restarted_after)
    return product_list(filters).filter(~Exists(swiped))


_mean: tuple[float, Vector] | None = None  # until when it may be used, and the average


def catalog_mean_embedding() -> Vector | None:
    """The average embedding of every product that has one, or None for an empty catalog.

    Each process remembers it for a minute: it is a scan of the whole table, needed by every feed
    and every single swipe, and it barely moves when a product is added (docs/load-test.md).
    """
    global _mean
    remembered = _mean
    if remembered is not None and time.monotonic() < remembered[0]:
        return remembered[1]
    value = ProductEmbedding.objects.aggregate(mean=VectorAvg("embedding"))["mean"]
    if value is None:
        return None
    mean = _as_vector(value)
    _mean = (time.monotonic() + MEAN_SECONDS, mean)
    return mean


def catalog_mean_forget() -> None:
    """For a catalog that is about to be replaced: tests and the feed benchmark."""
    global _mean
    _mean = None


def _as_vector(values: Sequence[float]) -> Vector:
    return tuple(float(v) for v in values)
