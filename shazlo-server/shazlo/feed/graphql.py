"""Feed operations: swipeRecord and swipeRecordBatch."""

import enum
import uuid

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsAuthenticated
from shazlo.auth.rate_limits import enforce_per_uid
from shazlo.core.exceptions import ApplicationError
from shazlo.core.rate_limit import Rule
from shazlo.feed.models import SwipeEvent
from shazlo.feed.services import SwipeData, SwipeResult, swipe_record
from shazlo.users.models import User

# A fast swiper does a few swipes a second; this leaves room for an offline queue catching up.
SWIPE_PER_USER = Rule("swipe_user", limit=300, window_seconds=60)
MAX_BATCH = 50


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


def _record_all(user: User, swipes: list[SwipeData]) -> list[SwipeResult]:
    return [swipe_record(user, swipe) for swipe in swipes]
