"""Feed: swipe_record, swipes_record, like_remove and feed_restart (the writes) and feed_get
(the slate shown to the person)."""

import enum
import random
import uuid
from dataclasses import dataclass

from django.db import IntegrityError, transaction
from django.db.models import F, Max

from shazlo.catalog.derive import COLOR_FAMILIES
from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.selectors import ProductFilters, product_get
from shazlo.core.exceptions import ApplicationError
from shazlo.feed.mix import Candidate, build_slate, cold_start_slate
from shazlo.feed.models import SwipeEvent, UserTasteCluster
from shazlo.feed.selectors import (
    EXPLORE_POOL,
    MAIN_CLUSTER,
    POOL_SIZE,
    candidates_nearest,
    candidates_random,
    catalog_mean_embedding,
    taste_get,
)
from shazlo.feed.taste import Vector, centered, cosine, taste_update
from shazlo.users.models import User, UserProfile

MAX_DWELL_MS = 3_600_000  # an hour: anything longer is a phone left on a table
MAX_POSITION = 1000
MIN_DISCOUNT_BPS, MAX_DISCOUNT_BPS = 100, 9900  # a discount filter is 1% to 99% off
MAX_CITIES = 20
MAX_CITY = 80  # BrandProfile.city holds this many characters
MAX_BRANDS = 20
MAX_BRAND = 120  # CatalogItem.brand_name holds this many characters
MAX_FABRICS = 20
MAX_FABRIC = 80  # CatalogItem.fabric holds this many characters
MAX_CATEGORIES = 20
MAX_CATEGORY = 80  # CatalogItem.category_slug holds this many characters
MAX_STORES = 20  # vendorIds
MAX_COLORS = len(COLOR_FAMILIES)


class SwipeResult(enum.Enum):
    RECORDED = "recorded"
    DUPLICATE = "duplicate"  # this client_event_id was already recorded; nothing changed
    UNKNOWN_PRODUCT = "unknown_product"  # missing or hidden: processed, not stored
    INVALID = "invalid"  # refused on its own (see SwipeOutcome.field); nothing stored


@dataclass(frozen=True)
class SwipeData:
    product_id: uuid.UUID
    action: SwipeEvent.Action
    client_event_id: uuid.UUID
    dwell_ms: int | None = None
    slate_id: uuid.UUID | None = None
    position: int | None = None


@dataclass(frozen=True)
class SwipeOutcome:
    """What happened to one swipe of a batch. `field` names what was wrong with an INVALID one."""

    client_event_id: uuid.UUID
    result: SwipeResult
    field: str | None = None


def swipes_record(user: User, swipes: list[SwipeData]) -> list[SwipeOutcome]:
    """Record several swipes in order and say what happened to each, in the same order.

    Each swipe is its own transaction, so one that is refused (INVALID) or skipped (its product
    is gone) does not stop the others, and the app knows exactly which ones Core kept. The app
    deletes a queued swipe only on an answer for that swipe; after an error for the whole
    request it sends them all again, which the client_event_id makes safe (the ones already
    kept come back DUPLICATE).
    """
    outcomes = []
    for swipe in swipes:
        field = _invalid_field(swipe)
        if field is not None:
            outcomes.append(SwipeOutcome(swipe.client_event_id, SwipeResult.INVALID, field))
            continue
        outcomes.append(SwipeOutcome(swipe.client_event_id, swipe_record(user, swipe)))
    return outcomes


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
            # Only this person's own earlier copy of the same swipe makes it a duplicate; any
            # other failure is a real error and must not be reported as "already recorded".
            if SwipeEvent.objects.filter(user=user, client_event_id=data.client_event_id).exists():
                return SwipeResult.DUPLICATE
            raise
        profile.total_swipes = F("total_swipes") + 1
        if data.action == SwipeEvent.Action.LIKE:
            profile.total_likes = F("total_likes") + 1
        profile.save(update_fields=["total_swipes", "total_likes", "updated_at"])
        _learn(user, item, data.action)
    return SwipeResult.RECORDED


def like_remove(user: User, product_id: uuid.UUID) -> None:
    """Take a product off the person's Liked list. Safe to repeat.

    Swipe history is append-only, so this records an UNLIKE after the like instead of deleting
    it; the Liked list follows each person's latest action per product. Nothing is recorded when
    the latest action is not a like (already removed, never liked, or a product that is gone).
    Taste is left alone: taking something off a list is not the same as disliking it.
    """
    with transaction.atomic():
        # The same lock as swipe_record, so a like and its removal cannot pass each other.
        UserProfile.objects.select_for_update().get(user=user)
        latest = (
            SwipeEvent.objects.filter(user=user, product_id=product_id)
            .order_by("-pk")
            .values_list("action", flat=True)
            .first()
        )
        if latest == SwipeEvent.Action.LIKE:
            SwipeEvent.objects.create(
                user=user, product_id=product_id, action=SwipeEvent.Action.UNLIKE
            )


def feed_restart(user: User) -> None:
    """The "Start swiping again" button: everything the person swiped on may come back.

    Remembers the person's latest swipe; swipes up to it stop hiding products, and swipes made
    after it hide them again as usual. Taken under the same lock as swipe_record, so a swipe
    arriving at the same moment is either before the marker or after it, never lost between.
    Taste and the Liked list are untouched. Repeating it simply moves the marker forward.
    """
    with transaction.atomic():
        profile = UserProfile.objects.select_for_update().get(user=user)
        latest = SwipeEvent.objects.filter(user=user).aggregate(latest=Max("pk"))["latest"]
        if latest is None:
            return  # never swiped: nothing is hidden
        profile.feed_restart_after_swipe_id = latest
        profile.save(update_fields=["feed_restart_after_swipe_id", "updated_at"])


def deleted_accounts_forget() -> int:
    """Delete the swipes and taste of deleted accounts, as docs/04b-database-notes.md section 6
    promises. A sweep, since users sits below the feed and cannot reach them. Returns the rows."""
    swipes, _ = SwipeEvent.objects.filter(user__deleted_at__isnull=False).delete()
    taste, _ = UserTasteCluster.objects.filter(user__deleted_at__isnull=False).delete()
    return swipes + taste


@dataclass(frozen=True)
class Slate:
    slate_id: uuid.UUID
    items: list[CatalogItem]
    category: str | None  # the strongest category's name, None when there is no taste to follow
    explanation: str


def feed_get(
    user: User, filters: ProductFilters | None = None, rng: random.Random | None = None
) -> Slate:
    """Ten products for the person to swipe through, never ones they already swiped on.

    With a taste: shortlist the nearest unseen products, re-rank them against the catalog mean
    (the same space the taste lives in), then mix 7 from the strongest category with 3 others.
    Without one: a random, category-varied slate to learn from. Nothing here changes any state.
    """
    filters = filters or ProductFilters()
    _validate_filters(filters)
    slate_id = uuid.uuid4()
    current = taste_get(user)
    mean = catalog_mean_embedding() if current is not None else None
    if current is None or mean is None:
        pool = candidates_random(user, filters)
        picked = cold_start_slate(_candidates(pool), rng or random.Random())  # noqa: S311
        explanation = "A mix of styles to find out what you like"
        category = None
    else:
        pool = candidates_nearest(user, filters, current[0], limit=POOL_SIZE)
        ranked = _rerank(pool, current[0], mean)
        if ranked:
            # The nearest products all tend to share one category, which would leave nothing
            # to fill the "3 others". Fetch the nearest ones from outside it separately.
            explore = candidates_nearest(
                user,
                filters,
                current[0],
                limit=EXPLORE_POOL,
                exclude_category=ranked[0].category_slug,
            )
            known = {item.pk for item in pool}
            extra = [item for item in explore if item.pk not in known]
            pool = pool + extra
            ranked = ranked + _rerank(extra, current[0], mean)
        picked = build_slate(_candidates(ranked))
        explanation = ""
        category = None
    by_id = {str(item.pk): item for item in pool}
    items = [by_id[c.product_id] for c in picked]
    if not items:
        return Slate(slate_id, [], None, "You have seen everything that matches for now")
    if current is not None and mean is not None:
        category = items[0].category_name  # the main category leads the slate
        explanation = f"More {category} you may like, with a few things to explore"
    return Slate(slate_id, items, category, explanation)


def _rerank(pool: list[CatalogItem], taste: Vector, mean: Vector) -> list[CatalogItem]:
    """Best first by cosine between the taste and each product relative to the catalog mean."""

    def score(item: CatalogItem) -> float:
        direction = centered(item.embedding.embedding, mean)
        return cosine(taste, direction) if direction is not None else -2.0

    return sorted(pool, key=score, reverse=True)


def _candidates(items: list[CatalogItem]) -> list[Candidate]:
    return [Candidate(product_id=str(item.pk), category=item.category_slug) for item in items]


def _validate_filters(filters: ProductFilters) -> None:
    low, high = filters.min_price_paise, filters.max_price_paise
    if (low is not None and low < 0) or (high is not None and high < 0):
        raise ApplicationError("Invalid price", {"code": "validation_error", "field": "price"})
    if low is not None and high is not None and low > high:
        raise ApplicationError(
            "The lowest price is above the highest", {"code": "validation_error", "field": "price"}
        )
    if filters.source not in (None, "vendor", "scraped"):
        raise ApplicationError("Unknown source", {"code": "validation_error", "field": "source"})
    discount = filters.min_discount_bps
    if discount is not None and not MIN_DISCOUNT_BPS <= discount <= MAX_DISCOUNT_BPS:
        raise ApplicationError(
            "Use a discount from 1% to 99%",
            {"code": "validation_error", "field": "minDiscountPercent"},
        )
    if len(filters.cities) > MAX_CITIES or any(
        not city.strip() or len(city) > MAX_CITY for city in filters.cities
    ):
        raise ApplicationError(
            f"Name up to {MAX_CITIES} cities", {"code": "validation_error", "field": "cities"}
        )
    if len(filters.brands) > MAX_BRANDS or any(
        not brand.strip() or len(brand) > MAX_BRAND for brand in filters.brands
    ):
        raise ApplicationError(
            f"Name up to {MAX_BRANDS} brands", {"code": "validation_error", "field": "brands"}
        )
    if len(filters.fabrics) > MAX_FABRICS or any(
        len(fabric) > MAX_FABRIC for fabric in filters.fabrics
    ):
        raise ApplicationError(
            f"Name up to {MAX_FABRICS} materials", {"code": "validation_error", "field": "fabric"}
        )
    if len(filters.categories) > MAX_CATEGORIES or any(
        len(category) > MAX_CATEGORY for category in filters.categories
    ):
        raise ApplicationError(
            f"Name up to {MAX_CATEGORIES} categories",
            {"code": "validation_error", "field": "categories"},
        )
    if len(filters.vendor_ids) > MAX_STORES:
        raise ApplicationError(
            f"Name up to {MAX_STORES} stores", {"code": "validation_error", "field": "vendorIds"}
        )
    if len(filters.colors) > MAX_COLORS:
        raise ApplicationError(
            f"Name up to {MAX_COLORS} colours", {"code": "validation_error", "field": "colors"}
        )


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


_INVALID_MESSAGES = {"dwellMs": "Invalid dwell time", "position": "Invalid position"}


def _invalid_field(data: SwipeData) -> str | None:
    """The first field of the swipe that is out of bounds, or None if it is fine."""
    if data.dwell_ms is not None and not 0 <= data.dwell_ms <= MAX_DWELL_MS:
        return "dwellMs"
    if data.position is not None and not 0 <= data.position <= MAX_POSITION:
        return "position"
    return None


def _validate(data: SwipeData) -> None:
    field = _invalid_field(data)
    if field is not None:
        raise ApplicationError(
            _INVALID_MESSAGES[field], {"code": "validation_error", "field": field}
        )
