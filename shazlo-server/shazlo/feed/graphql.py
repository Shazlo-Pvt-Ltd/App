"""Feed operations: feed, feedRestart, likedProducts, likeRemove, swipeRecord, swipeEventsRecord
(a result per swipe, for the app's queue) and swipeRecordBatch (kept for older clients)."""

import enum
import uuid
from datetime import datetime

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsAuthenticated
from shazlo.auth.rate_limits import enforce_per_uid
from shazlo.catalog.graphql import Product
from shazlo.catalog.selectors import ProductFilters
from shazlo.core.exceptions import ApplicationError
from shazlo.core.rate_limit import Rule
from shazlo.feed.models import SwipeEvent
from shazlo.feed.selectors import liked_products
from shazlo.feed.services import (
    SwipeData,
    SwipeOutcome,
    SwipeResult,
    feed_get,
    feed_restart,
    like_remove,
    swipe_record,
    swipes_record,
)
from shazlo.users.models import User

# A fast swiper does a few swipes a second; this leaves room for an offline queue catching up.
SWIPE_PER_USER = Rule("swipe_user", limit=300, window_seconds=60)
MAX_BATCH = 50
# Each call ranks a few hundred products, so this is tighter than swiping.
FEED_PER_USER = Rule("feed_user", limit=60, window_seconds=60)


@strawberry.enum
class SwipeAction(enum.Enum):
    LIKE = "like"
    DISLIKE = "dislike"
    SAVE = "save"
    CART = "cart"
    ORDER = "order"


@strawberry.input
class SwipeInput:
    product_id: uuid.UUID
    action: SwipeAction
    # The app's id for this swipe. Sending it again (a retry) changes nothing.
    client_event_id: uuid.UUID
    dwell_ms: int | None = None
    slate_id: uuid.UUID | None = None
    position: int | None = None


@strawberry.enum
class SwipeEventStatus(enum.Enum):
    RECORDED = "recorded"  # stored now
    DUPLICATE = "duplicate"  # this clientEventId was already stored: nothing changed
    SKIPPED = "skipped"  # processed, NOT stored: the product is gone or hidden
    INVALID = "invalid"  # refused on its own (see code and field): NOT stored


_STATUS_OF = {
    SwipeResult.RECORDED: SwipeEventStatus.RECORDED,
    SwipeResult.DUPLICATE: SwipeEventStatus.DUPLICATE,
    SwipeResult.UNKNOWN_PRODUCT: SwipeEventStatus.SKIPPED,
    SwipeResult.INVALID: SwipeEventStatus.INVALID,
}


@strawberry.type
class SwipeEventResult:
    client_event_id: uuid.UUID
    status: SwipeEventStatus
    code: str | None  # for INVALID: "validation_error"
    field: str | None  # for INVALID: the input field that was wrong


@strawberry.type
class SwipeBatchResult:
    # One result per input, in the same order.
    results: list[SwipeEventResult]


def _result(outcome: SwipeOutcome) -> SwipeEventResult:
    invalid = outcome.result is SwipeResult.INVALID
    return SwipeEventResult(
        client_event_id=outcome.client_event_id,
        status=_STATUS_OF[outcome.result],
        code="validation_error" if invalid else None,
        field=outcome.field,
    )


@strawberry.enum
class ProductGender(enum.Enum):
    WOMEN = "women"
    MEN = "men"
    UNISEX = "unisex"


@strawberry.input
class FeedInput:
    """Every field is optional: leave it out to mean "any". closetId arrives with closets."""

    gender: ProductGender | None = None
    min_price_paise: int | None = None
    max_price_paise: int | None = None
    fabric: list[str] | None = None
    categories: list[str] | None = None  # category slugs
    vendor_ids: list[uuid.UUID] | None = None
    source: str | None = None  # "vendor" or "scraped"


@strawberry.type
class FeedBatch:
    slate_id: uuid.UUID  # send it back with each swipe so we know where it was shown
    products: list[Product]
    category: str | None
    explanation: str | None


def _feed(user: User, input: FeedInput) -> FeedBatch:  # noqa: A002
    filters = ProductFilters(
        gender=input.gender.value if input.gender else None,
        min_price_paise=input.min_price_paise,
        max_price_paise=input.max_price_paise,
        fabrics=input.fabric or (),
        categories=input.categories or (),
        vendor_ids=input.vendor_ids or (),
        source=input.source,
    )
    slate = feed_get(user, filters)
    return FeedBatch(
        slate_id=slate.slate_id,
        products=[Product.from_item(item) for item in slate.items],
        category=slate.category,
        explanation=slate.explanation,
    )


@strawberry.type
class LikedProduct:
    product: Product
    liked_at: datetime
    cursor: str  # pass the last one back as `cursor` for the next page


def _liked(user: User, cursor: str | None, limit: int | None) -> list[LikedProduct]:
    return [
        LikedProduct(
            product=Product.from_item(like.product), liked_at=like.liked_at, cursor=like.cursor
        )
        for like in liked_products(user, cursor=cursor, limit=limit)
    ]


@strawberry.type
class FeedQuery:
    # Guests get a feed too: it is the first thing a new person sees.
    @strawberry.field(permission_classes=[IsAuthenticated])
    async def feed(self, info: Info, input: FeedInput) -> FeedBatch:  # noqa: A002
        """Ten products to swipe through: 7 from the strongest category, 3 to explore."""
        user = await current_user(info)
        await enforce_per_uid(FEED_PER_USER, str(user.pk))
        return await sync_to_async(_feed)(user, input)

    # Guests like products too, so they have a Liked list.
    @strawberry.field(permission_classes=[IsAuthenticated])
    async def liked_products(
        self, info: Info, cursor: str | None = None, limit: int | None = None
    ) -> list[LikedProduct]:
        """The Liked tab: what the person liked and has not taken back, newest first (20 a page,
        50 at most). Only Core's recorded likes count; a swipe still in the app's queue is not
        here yet. Sold-out products stay, with their sizes sold out."""
        user = await current_user(info)
        return await sync_to_async(_liked)(user, cursor, limit)


def _data(swipe: SwipeInput) -> SwipeData:
    return SwipeData(
        product_id=swipe.product_id,
        action=SwipeEvent.Action(swipe.action.value),
        client_event_id=swipe.client_event_id,
        dwell_ms=swipe.dwell_ms,
        slate_id=swipe.slate_id,
        position=swipe.position,
    )


@strawberry.type
class FeedMutation:
    # Guests swipe too: the taste they build carries over when they sign up.
    @strawberry.mutation(permission_classes=[IsAuthenticated])
    async def swipe_record(self, info: Info, input: SwipeInput) -> bool:  # noqa: A002
        """Record one swipe. True whether it was new or a repeat of one already recorded."""
        user = await current_user(info)
        await enforce_per_uid(SWIPE_PER_USER, str(user.pk))
        await sync_to_async(swipe_record)(user, _data(input))
        return True

    @strawberry.mutation(permission_classes=[IsAuthenticated])
    async def swipe_record_batch(self, info: Info, inputs: list[SwipeInput]) -> bool:
        """Record several swipes in order, for an app catching up after being offline.

        A swipe on a product that is gone is skipped rather than failing the whole batch.
        """
        if len(inputs) > MAX_BATCH:
            raise ApplicationError(
                f"At most {MAX_BATCH} swipes at a time",
                {"code": "batch_too_large", "max": MAX_BATCH},
            )
        user = await current_user(info)
        for _ in inputs:  # every swipe counts against the limit, however it arrives
            await enforce_per_uid(SWIPE_PER_USER, str(user.pk))
        await sync_to_async(_record_all)(user, [_data(i) for i in inputs])
        return True

    @strawberry.mutation(permission_classes=[IsAuthenticated])
    async def feed_restart(self, info: Info) -> bool:
        """The "Start swiping again" button on "You have seen it all": products already swiped
        can come back to the feed. Taste and the Liked list stay. Then ask for `feed` again."""
        user = await current_user(info)
        await enforce_per_uid(FEED_PER_USER, str(user.pk))
        await sync_to_async(feed_restart)(user)
        return True

    @strawberry.mutation(permission_classes=[IsAuthenticated])
    async def like_remove(self, info: Info, product_id: uuid.UUID) -> bool:
        """Take a product off the Liked list (the cross on a liked item). Safe to repeat: true
        whether or not it was on the list."""
        user = await current_user(info)
        await enforce_per_uid(SWIPE_PER_USER, str(user.pk))
        await sync_to_async(like_remove)(user, product_id)
        return True

    @strawberry.mutation(permission_classes=[IsAuthenticated])
    async def swipe_events_record(self, info: Info, inputs: list[SwipeInput]) -> SwipeBatchResult:
        """Record up to 50 swipes in order and say what happened to each one.

        Use this from the app's swipe queue: delete a queued swipe only when its own result
        comes back. RECORDED and DUPLICATE mean Core has it; SKIPPED means the product is gone
        and the swipe was not kept (do not show it as liked); INVALID means this one swipe was
        refused. After an error for the whole request, send the batch again as it is: a rate
        limit, too many swipes or a sign-in problem are refused before anything is written, and
        any swipe kept before another failure comes back as DUPLICATE.
        """
        if len(inputs) > MAX_BATCH:
            raise ApplicationError(
                f"At most {MAX_BATCH} swipes at a time",
                {"code": "batch_too_large", "max": MAX_BATCH},
            )
        user = await current_user(info)
        for _ in inputs:  # every swipe counts against the limit, and all are charged first
            await enforce_per_uid(SWIPE_PER_USER, str(user.pk))
        outcomes = await sync_to_async(swipes_record)(user, [_data(i) for i in inputs])
        return SwipeBatchResult(results=[_result(outcome) for outcome in outcomes])


def _record_all(user: User, swipes: list[SwipeData]) -> list[SwipeResult]:
    return [swipe_record(user, swipe) for swipe in swipes]
