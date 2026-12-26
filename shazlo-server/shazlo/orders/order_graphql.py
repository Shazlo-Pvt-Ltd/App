"""Order types and the order queries (docs/05-api-design.md section 3).

`orderPlace` is in shazlo/api/checkout_graphql.py, because placing an order also records a
swipe for the feed, and orders and feed are sibling layers that may not import each other.
"""

import dataclasses
import datetime
import enum
import uuid
from typing import Any

import strawberry
from asgiref.sync import sync_to_async
from django.conf import settings
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsCustomer
from shazlo.auth.rate_limits import enforce_per_uid
from shazlo.catalog.graphql import Vendor
from shazlo.core.exceptions import ApplicationError
from shazlo.core.rate_limit import Rule
from shazlo.orders.models import Order as OrderModel
from shazlo.orders.models import OrderItem as ItemModel
from shazlo.orders.returns import return_request
from shazlo.orders.selectors import order_cursor, order_get, order_list
from shazlo.orders.transitions import order_cancel
from shazlo.users.models import User

ORDER_WRITE_PER_USER = Rule("order_write_user", limit=30, window_seconds=60)


# The GraphQL enums repeat the pure ones by value; test_order_api.py checks they stay in step.
@strawberry.enum(name="OrderStatus")
class OrderStatusType(enum.Enum):
    PLACED = "placed"
    CONFIRMED = "confirmed"
    SHIPPED = "shipped"
    DELIVERED = "delivered"
    CANCELLED = "cancelled"
    RETURN_REQUESTED = "return_requested"
    RETURNED = "returned"
    REFUNDED = "refunded"


@strawberry.enum(name="PaymentMethod")
class PaymentMethodType(enum.Enum):
    COD = "cod"
    UPI_ON_DELIVERY = "upi_on_delivery"
    ONLINE = "online"


@strawberry.enum(name="PaymentStatus")
class PaymentStatusType(enum.Enum):
    PENDING = "pending"
    PAID = "paid"
    FAILED = "failed"
    REFUNDED = "refunded"


@strawberry.type
class OrderItem:
    id: uuid.UUID  # what returnRequest takes
    title: str
    size: str | None
    color: str | None
    image_url: str | None
    unit_price_paise: int
    quantity: int

    @staticmethod
    def from_model(item: ItemModel) -> "OrderItem":
        return OrderItem(
            id=item.pk,
            title=item.title,
            size=item.size or None,
            color=item.color or None,
            image_url=item.image_url or None,
            unit_price_paise=item.unit_price_paise,
            quantity=item.quantity,
        )


@strawberry.type
class StatusStep:
    status: OrderStatusType
    at: datetime.datetime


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

    @staticmethod
    def from_snapshot(snapshot: dict[str, Any]) -> "CheckoutAddress":
        """A stored copy, whichever release of Core wrote it. A field it lacks reads as empty and
        one this release does not know is left out, so an odd copy never fails a whole list."""
        names = (field.name for field in dataclasses.fields(CheckoutAddress))
        return CheckoutAddress(**{name: snapshot.get(name) or "" for name in names})


@strawberry.type
class Order:
    id: uuid.UUID
    number: str
    status: OrderStatusType
    payment_method: PaymentMethodType
    payment_status: PaymentStatusType
    vendor: Vendor
    items: list[OrderItem]
    subtotal_paise: int
    delivery_fee_paise: int
    total_paise: int
    placed_at: datetime.datetime
    # When an unpaid online order will be cancelled. Null for cash and UPI on delivery.
    payment_due_at: datetime.datetime | None
    eta: datetime.datetime | None  # no estimate is made yet
    history: list[StatusStep]
    # Where it was to go when it was placed, whatever has been done to the saved address since.
    # Null once the account is erased.
    delivery_address: CheckoutAddress | None
    # Pass to `orders(cursor:)` to get the orders after this one.
    cursor: str

    @staticmethod
    def from_model(order: OrderModel) -> "Order":
        due = None
        # The unpaid timer cancels a placed online order whose payment is pending or failed (a
        # failed attempt can be tried again) at this time.
        if (
            order.payment_method == "online"
            and order.status == "placed"
            and order.payment_status in ("pending", "failed")
        ):
            due = order.placed_at + datetime.timedelta(
                minutes=settings.ONLINE_PAYMENT_TIMEOUT_MINUTES
            )
        return Order(
            id=order.pk,
            number=order.number,
            status=OrderStatusType(order.status),
            payment_method=PaymentMethodType(order.payment_method),
            payment_status=PaymentStatusType(order.payment_status),
            vendor=Vendor(id=order.vendor_id, name=order.vendor_name),
            items=[OrderItem.from_model(i) for i in order.items.all()],
            subtotal_paise=order.subtotal_paise,
            delivery_fee_paise=order.delivery_fee_paise,
            total_paise=order.total_paise,
            placed_at=order.placed_at,
            payment_due_at=due,
            eta=None,
            history=[
                StatusStep(status=OrderStatusType(e.to_status), at=e.created_at)
                for e in order.events.all()
            ],
            delivery_address=_delivery_address(order.address_snapshot),
            cursor=order_cursor(order),
        )


def _delivery_address(snapshot: dict[str, Any]) -> CheckoutAddress | None:
    """The order's own copy of the address. Erasure keeps the keys and empties them."""
    return CheckoutAddress.from_snapshot(snapshot) if snapshot.get("line1") else None


def _list(user: User, cursor: str | None, limit: int | None) -> list[Order]:
    return [Order.from_model(o) for o in order_list(user, cursor=cursor, limit=limit)]


def _one(user: User, order_id: uuid.UUID) -> Order | None:
    found = order_get(user, order_id)
    return Order.from_model(found) if found is not None else None


@strawberry.type
class OrderQuery:
    @strawberry.field(permission_classes=[IsCustomer])
    async def orders(
        self, info: Info, cursor: str | None = None, limit: int | None = None
    ) -> list[Order]:
        """Your orders, newest first. 20 by default, at most 50 a page."""
        user = await current_user(info)
        return await sync_to_async(_list)(user, cursor, limit)

    @strawberry.field(permission_classes=[IsCustomer])
    async def order(self, info: Info, id: uuid.UUID) -> Order | None:  # noqa: A002
        """One of your orders, or null if it does not exist or is not yours."""
        user = await current_user(info)
        return await sync_to_async(_one)(user, id)


def _fresh(user: User, order_id: uuid.UUID) -> Order:
    found = order_get(user, order_id)
    if found is None:  # cannot happen right after a successful change
        raise ApplicationError("Not found", {"code": "not_found"})
    return Order.from_model(found)


def _cancel(user: User, order_id: uuid.UUID, reason: str | None) -> Order:
    return _fresh(user, order_cancel(user, order_id, reason or "").pk)


def _return(user: User, order_id: uuid.UUID, item_ids: list[uuid.UUID], reason: str) -> Order:
    return _fresh(user, return_request(user, order_id, item_ids, reason).pk)


@strawberry.type
class OrderMutation:
    @strawberry.mutation(permission_classes=[IsCustomer])
    async def order_cancel(self, info: Info, id: uuid.UUID, reason: str | None = None) -> Order:  # noqa: A002
        """Cancel your order while it is placed or confirmed. Cancelling again is fine."""
        user = await current_user(info)
        await enforce_per_uid(ORDER_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_cancel)(user, id, reason)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def return_request(
        self, info: Info, order_id: uuid.UUID, item_ids: list[uuid.UUID], reason: str
    ) -> Order:
        """Ask to send delivered items back. Only for items that allow returns, inside their
        return window. The vendor then approves or declines."""
        user = await current_user(info)
        await enforce_per_uid(ORDER_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_return)(user, order_id, item_ids, reason)
