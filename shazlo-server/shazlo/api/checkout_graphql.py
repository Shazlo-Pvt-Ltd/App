"""Checkout: orderPlace, and checkout attempts (ADR 0006) that the app uses instead of it.

Placing an order is an `order` swipe too: it is the strongest signal of taste there is. Orders
and feed are sibling layers that may not import each other, so this lives in the api layer,
which sits above both (like closetAddToCart).
"""

import datetime
import enum
import logging
import uuid
from typing import Any

import strawberry
from asgiref.sync import sync_to_async
from strawberry.scalars import JSON
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsCustomer
from shazlo.auth.rate_limits import enforce_per_uid
from shazlo.catalog.graphql import Vendor
from shazlo.core.rate_limit import Rule
from shazlo.feed.models import SwipeEvent
from shazlo.feed.selectors import swipe_client_ids_recorded
from shazlo.feed.services import SwipeData, swipe_record
from shazlo.orders.attempts import checkout_cancel, checkout_confirm, checkout_start
from shazlo.orders.checkout import order_place
from shazlo.orders.models import CheckoutAttempt as AttemptModel
from shazlo.orders.models import Order as OrderModel
from shazlo.orders.online import online_payment_start
from shazlo.orders.order_graphql import Order, PaymentMethodType
from shazlo.orders.selectors import (
    checkout_attempt_by_key,
    checkout_attempt_get,
    order_list_by_group,
    order_list_by_ids,
)
from shazlo.users.models import User

logger = logging.getLogger(__name__)

ORDER_PLACE_PER_USER = Rule("order_place_user", limit=10, window_seconds=60)
# Start, confirm and cancel together. A review screen opened, left and reopened is a start each
# time, so this is looser than orderPlace's limit.
CHECKOUT_PER_USER = Rule("checkout_user", limit=30, window_seconds=60)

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


# The GraphQL enums repeat the pure ones by value; test_checkout_attempt_api.py checks they stay
# in step.
@strawberry.enum(name="CheckoutAttemptStatus")
class AttemptStatusType(enum.Enum):
    OPEN = "open"
    COMMITTED = "committed"
    REJECTED = "rejected"
    CANCELLED = "cancelled"
    EXPIRED = "expired"


@strawberry.enum(name="CheckoutAttemptReason")
class AttemptReasonType(enum.Enum):
    SUPERSEDED = "superseded"
    CANCELLED_BY_CUSTOMER = "cancelled_by_customer"
    EXPIRED = "expired"
    CART_CHANGED = "cart_changed"
    PRICE_CHANGED = "price_changed"
    STOCK_UNAVAILABLE = "stock_unavailable"
    NOT_SERVICEABLE = "not_serviceable"
    VENDOR_NOT_APPROVED = "vendor_not_approved"
    PAYMENT_UNAVAILABLE = "payment_unavailable"


@strawberry.input
class CheckoutStartInput:
    address_id: uuid.UUID
    payment_method: PaymentMethodType
    note: str | None = None


@strawberry.type
class CheckoutLine:
    product_id: uuid.UUID
    variant_id: uuid.UUID
    title: str
    size: str | None
    color: str | None
    image_url: str | None
    quantity: int
    unit_price_paise: int
    line_total_paise: int


@strawberry.type
class CheckoutGroup:
    """One vendor's part: it becomes one order."""

    vendor: Vendor
    subtotal_paise: int
    delivery_fee_paise: int
    total_paise: int


@strawberry.type
class CheckoutAddress:
    recipient_name: str
    phone: str
    line1: str
    line2: str
    landmark: str
    city: str
    state: str
    pincode: str


@strawberry.type
class CheckoutAttempt:
    """The quote as start stored it, and what became of it. Everything shown on the review
    screen comes from here, never from the cart."""

    id: uuid.UUID
    status: AttemptStatusType
    reason: AttemptReasonType | None
    # What the reason was about, e.g. {"variantIds": [...]} or the short stock {"lines": [...]}.
    reason_extra: JSON | None
    expires_at: datetime.datetime
    payment_method: PaymentMethodType
    lines: list[CheckoutLine]
    groups: list[CheckoutGroup]
    total_paise: int
    delivery_address: CheckoutAddress
    note: str | None
    orders: list[Order]  # empty unless COMMITTED

    @staticmethod
    def from_model(attempt: AttemptModel, orders: list[OrderModel]) -> "CheckoutAttempt":
        quote: dict[str, Any] = attempt.snapshot
        return CheckoutAttempt(
            id=attempt.pk,
            status=AttemptStatusType(attempt.status),
            reason=AttemptReasonType(attempt.reason) if attempt.reason else None,
            reason_extra=attempt.reason_extra or None,
            expires_at=attempt.expires_at,
            payment_method=PaymentMethodType(attempt.payment_method),
            lines=[
                CheckoutLine(
                    product_id=uuid.UUID(line["product_id"]),
                    variant_id=uuid.UUID(line["variant_id"]),
                    title=line["title"],
                    size=line["size"] or None,
                    color=line["color"] or None,
                    image_url=line["image_url"] or None,
                    quantity=line["quantity"],
                    unit_price_paise=line["unit_price_paise"],
                    line_total_paise=line["unit_price_paise"] * line["quantity"],
                )
                for line in quote["lines"]
            ],
            groups=[
                CheckoutGroup(
                    vendor=Vendor(id=uuid.UUID(group["vendor_id"]), name=group["vendor_name"]),
                    subtotal_paise=group["subtotal_paise"],
                    delivery_fee_paise=group["delivery_fee_paise"],
                    total_paise=group["total_paise"],
                )
                for group in quote["groups"]
            ],
            total_paise=quote["total_paise"],
            delivery_address=CheckoutAddress(**quote["address"]),
            note=quote["note"] or None,
            orders=[Order.from_model(o) for o in orders],
        )


@strawberry.type
class CheckoutConfirmPayload:
    attempt: CheckoutAttempt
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


def _after_placing(user: User, orders: list[OrderModel]) -> PaymentIntent | None:
    """What follows any placing (and any repeat of one): the order swipes, and for ONLINE the
    payment to start. Starting the payment may cancel the orders, so reload them afterwards."""
    _record_order_swipes(user, orders)
    if not orders or orders[0].payment_method != PaymentMethodType.ONLINE.value:
        return None
    started = online_payment_start(orders)
    if started is None:
        return None
    return PaymentIntent(
        provider=started.provider,
        razorpay_order_id=started.razorpay_order_id,
        amount_paise=started.amount_paise,
        key_id=started.key_id,
    )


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
    intent = _after_placing(user, orders)
    fresh = [Order.from_model(o) for o in _reload(user, orders)]
    return OrderPlacePayload(orders=fresh, payment=intent)


def _attempt(user: User, attempt: AttemptModel) -> CheckoutAttempt:
    orders = (
        order_list_by_group(user, attempt.checkout_group_id)
        if attempt.checkout_group_id is not None
        else []
    )
    return CheckoutAttempt.from_model(attempt, orders)


def _start(user: User, data: CheckoutStartInput, idempotency_key: str) -> CheckoutAttempt:
    attempt = checkout_start(
        user,
        address_id=data.address_id,
        payment_method=data.payment_method.value,
        idempotency_key=idempotency_key,
        note=data.note or "",
    )
    return _attempt(user, attempt)


def _confirm(user: User, attempt_id: uuid.UUID) -> CheckoutConfirmPayload:
    attempt, orders = checkout_confirm(user, attempt_id)
    payment = _after_placing(user, orders)
    return CheckoutConfirmPayload(attempt=_attempt(user, attempt), payment=payment)


def _cancel(user: User, attempt_id: uuid.UUID) -> CheckoutAttempt:
    return _attempt(user, checkout_cancel(user, attempt_id))


def _find(user: User, attempt: AttemptModel | None) -> CheckoutAttempt | None:
    return _attempt(user, attempt) if attempt is not None else None


@strawberry.type
class CheckoutQuery:
    @strawberry.field(permission_classes=[IsCustomer])
    async def checkout_attempt(self, info: Info, id: uuid.UUID) -> CheckoutAttempt | None:
        """One of your checkout attempts; null if it does not exist or is not yours."""
        user = await current_user(info)
        return await sync_to_async(lambda: _find(user, checkout_attempt_get(user, id)))()

    @strawberry.field(permission_classes=[IsCustomer])
    async def checkout_attempt_by_key(
        self, info: Info, idempotency_key: str
    ) -> CheckoutAttempt | None:
        """The attempt your checkoutStart with this key made; null if it never got that far, or
        if it ended without orders and has since been deleted (30 days later)."""
        user = await current_user(info)
        return await sync_to_async(
            lambda: _find(user, checkout_attempt_by_key(user, idempotency_key))
        )()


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

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def checkout_start(
        self, info: Info, input: CheckoutStartInput, idempotency_key: str
    ) -> CheckoutAttempt:
        """Quote your bag for review: places nothing and holds no stock. The same key and input
        return the same attempt; the same key with other input is idempotency_conflict."""
        user = await current_user(info)
        await enforce_per_uid(CHECKOUT_PER_USER, str(user.pk))
        return await sync_to_async(_start)(user, input, idempotency_key)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def checkout_confirm(self, info: Info, attempt_id: uuid.UUID) -> CheckoutConfirmPayload:
        """Place exactly what the attempt quoted, or end it (attempt_closed, with the reason).
        A committed attempt returns its orders again."""
        user = await current_user(info)
        await enforce_per_uid(CHECKOUT_PER_USER, str(user.pk))
        return await sync_to_async(_confirm)(user, attempt_id)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def checkout_cancel(self, info: Info, attempt_id: uuid.UUID) -> CheckoutAttempt:
        """After this returns the attempt can never place an order. An attempt that already
        ended is returned as it is, with its orders if it was committed."""
        user = await current_user(info)
        await enforce_per_uid(CHECKOUT_PER_USER, str(user.pk))
        return await sync_to_async(_cancel)(user, attempt_id)
