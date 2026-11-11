"""orderPlace: the one operation that needs both orders and the feed.

Placing an order is an `order` swipe too: it is the strongest signal of taste there is. Orders
and feed are sibling layers that may not import each other, so this lives in the api layer,
which sits above both (like closetAddToCart).
"""

import logging
import uuid

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsCustomer
from shazlo.auth.rate_limits import enforce_per_uid
from shazlo.core.rate_limit import Rule
from shazlo.feed.models import SwipeEvent
from shazlo.feed.selectors import swipe_client_ids_recorded
from shazlo.feed.services import SwipeData, swipe_record
from shazlo.orders.checkout import order_place
from shazlo.orders.models import Order as OrderModel
from shazlo.orders.online import online_payment_start
from shazlo.orders.order_graphql import Order, PaymentMethodType
from shazlo.orders.selectors import order_list_by_ids
from shazlo.users.models import User

logger = logging.getLogger(__name__)

ORDER_PLACE_PER_USER = Rule("order_place_user", limit=10, window_seconds=60)

# An order item always gets the same swipe id, so retrying an order never records a second swipe.
_SWIPE_NAMESPACE = uuid.UUID("0d1a5c3e-6b7f-4e28-9a41-5c2f8e7d3b60")


@strawberry.input
class OrderPlaceInput:
    address_id: uuid.UUID
    payment_method: PaymentMethodType
    note: str | None = None


@strawberry.type
class PaymentIntent:
    provider: str
    razorpay_order_id: str
    amount_paise: int
    key_id: str


@strawberry.type
class OrderPlacePayload:
    orders: list[Order]
    payment: PaymentIntent | None  # only for ONLINE


def _record_order_swipes(user: User, orders: list[OrderModel]) -> None:
    """Tell the feed what was bought. The order is already saved, so this must never fail it.

    Swipes already recorded (a repeat of the same idempotency key) are found in one query and
    skipped, so a retried checkout does no per-item work."""
    wanted = [
        (item, uuid.uuid5(_SWIPE_NAMESPACE, str(item.pk)))
        for order in orders
        for item in order.items.all()
    ]
    recorded = swipe_client_ids_recorded(user, [event_id for _, event_id in wanted])
    for item, event_id in wanted:
        if event_id in recorded:
            continue
        try:
            swipe_record(
                user,
                SwipeData(
                    product_id=item.product_id,
                    action=SwipeEvent.Action.ORDER,
                    client_event_id=event_id,
                ),
            )
        except Exception:
            logger.exception("could not record the order swipe for item %s", item.pk)


def _reload(user: User, orders: list[OrderModel]) -> list[OrderModel]:
    by_id = {o.pk: o for o in order_list_by_ids(user, [o.pk for o in orders])}
    return [by_id[o.pk] for o in orders]


def _place(user: User, data: OrderPlaceInput, idempotency_key: str) -> OrderPlacePayload:
    orders = order_place(
        user,
        address_id=data.address_id,
        payment_method=data.payment_method.value,
        idempotency_key=idempotency_key,
        note=data.note or "",
    )
    _record_order_swipes(user, orders)
    intent = None
    if data.payment_method is PaymentMethodType.ONLINE:
        started = online_payment_start(orders)
        if started is not None:
            intent = PaymentIntent(
                provider=started.provider,
                razorpay_order_id=started.razorpay_order_id,
                amount_paise=started.amount_paise,
                key_id=started.key_id,
            )
        # Reload: starting the payment may have cancelled the orders.
    fresh = [Order.from_model(o) for o in _reload(user, orders)]
    return OrderPlacePayload(orders=fresh, payment=intent)


@strawberry.type
class CheckoutMutation:
    @strawberry.mutation(permission_classes=[IsCustomer])
    async def order_place(
        self,
        info: Info,
        input: OrderPlaceInput,
        idempotency_key: str,
    ) -> OrderPlacePayload:
        """Place your cart as orders, one per vendor. Sending the same idempotencyKey again
        returns the same orders, so a retry after a dropped connection is safe."""
        user = await current_user(info)
        await enforce_per_uid(ORDER_PLACE_PER_USER, str(user.pk))
        return await sync_to_async(_place)(user, input, idempotency_key)
