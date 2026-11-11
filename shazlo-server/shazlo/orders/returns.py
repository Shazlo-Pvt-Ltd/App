"""Returns: the customer asks, the vendor decides.

    delivered --return_request--> return_requested --approve--> returned   (stock goes back)
                                         |
                                         +--decline--> delivered           (told why)

A return is for whole order lines, only for items whose product allows returns, and only inside
that item's return window, counted from the delivery (the window the item had when it was bought,
so a later change to the product's policy cannot take a return away). While a return is open the
order is `return_requested`, which also stops a second request: one open return per order.

return_decide is called by the vendor-admin service in phase 6 (through the internal endpoint).
"""

import uuid
from collections.abc import Sequence
from datetime import datetime

from django.db import transaction
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.inventory import stock_restock
from shazlo.orders.models import Order, OrderItem, Return, ReturnItem
from shazlo.orders.states import (
    Actor,
    OrderStatus,
    ReturnStatus,
    return_window_open,
)
from shazlo.orders.transitions import order_move
from shazlo.users.models import User

MAX_REASON_LENGTH = 300


def _not_found() -> ApplicationError:
    return ApplicationError("Not found", {"code": "not_found"})


def _invalid(field: str, message: str) -> ApplicationError:
    return ApplicationError(
        "Invalid return", {"code": "validation_error", "fields": {field: message}}
    )


def return_request(
    user: User,
    order_id: uuid.UUID,
    item_ids: Sequence[uuid.UUID],
    reason: str,
    *,
    now: datetime | None = None,
) -> Order:
    """The customer asks to send these order lines back. Returns the order, now return_requested."""
    reason = reason.strip()
    wanted = list(dict.fromkeys(item_ids))
    if not wanted:
        raise _invalid("itemIds", "Choose at least one item")
    if not reason or len(reason) > MAX_REASON_LENGTH:
        raise _invalid("reason", f"Use 1 to {MAX_REASON_LENGTH} characters")
    when = now or timezone.now()

    with transaction.atomic():
        order = Order.objects.select_for_update().filter(pk=order_id, customer=user).first()
        if order is None:
            raise _not_found()
        if OrderStatus(order.status) is not OrderStatus.DELIVERED or order.delivered_at is None:
            raise ApplicationError(
                "Only a delivered order can be returned",
                {"code": "invalid_transition", "from": order.status, "to": "return_requested"},
            )
        items = {i.pk: i for i in OrderItem.objects.filter(order=order, pk__in=wanted)}
        if len(items) != len(wanted):
            raise _not_found()  # an item that is not in this order

        refused = [_refusal(items[i], order.delivered_at, when) for i in wanted]
        problems = {str(i): why for i, why in zip(wanted, refused, strict=True) if why}
        if problems:
            raise ApplicationError(
                "Some of these items cannot be returned",
                {"code": "return_not_allowed", "items": problems},
            )

        request = Return.objects.create(order=order, reason=reason, requested_by=user)
        ReturnItem.objects.bulk_create(
            [
                ReturnItem(return_request=request, order_item=items[i], quantity=items[i].quantity)
                for i in wanted
            ]
        )
        return order_move(
            order.pk,
            OrderStatus.RETURN_REQUESTED,
            Actor.CUSTOMER,
            actor_id=user.pk,
            customer_id=user.pk,
            reason=reason[:200],
            now=when,
        )


def _refusal(item: OrderItem, delivered_at: datetime, now: datetime) -> str | None:
    if not item.returnable or item.return_window_days <= 0:
        return "not_returnable"
    if not return_window_open(delivered_at, now, item.return_window_days):
        return "window_closed"
    return None


def return_decide(
    return_id: uuid.UUID,
    *,
    approve: bool,
    actor: Actor = Actor.VENDOR,
    actor_id: uuid.UUID | None = None,
    vendor_id: uuid.UUID | None = None,
    decline_reason: str = "",
    now: datetime | None = None,
) -> Order:
    """The vendor (or an admin) approves or declines a return. Deciding the same way twice is
    fine and changes nothing; changing a decision is not allowed."""
    decline_reason = decline_reason.strip()
    if not approve and not decline_reason:
        raise _invalid("declineReason", "Say why the return is declined")
    if len(decline_reason) > MAX_REASON_LENGTH:
        raise _invalid("declineReason", f"At most {MAX_REASON_LENGTH} characters")
    when = now or timezone.now()

    existing = Return.objects.filter(pk=return_id).values_list("order_id", flat=True).first()
    if existing is None:
        raise _not_found()
    with transaction.atomic():
        # Lock the order first, as every other change to an order does, then the return.
        order = Order.objects.select_for_update().get(pk=existing)
        if vendor_id is not None and order.vendor_id != vendor_id:
            raise _not_found()
        request = Return.objects.select_for_update().get(pk=return_id)

        decided = ReturnStatus(request.status)
        wanted = ReturnStatus.APPROVED if approve else ReturnStatus.DECLINED
        if decided is wanted:
            return order  # the same decision again
        if decided is not ReturnStatus.REQUESTED:
            raise ApplicationError(
                "This return has already been decided", {"code": "already_decided"}
            )

        request.status = wanted.value
        request.resolved_at = when
        request.decline_reason = "" if approve else decline_reason
        request.save(update_fields=["status", "resolved_at", "decline_reason", "updated_at"])

        if approve:
            order = order_move(order.pk, OrderStatus.RETURNED, actor, actor_id=actor_id, now=when)
            # Assumption (architecture 6.6): returned goods are resaleable.
            back: dict[uuid.UUID, int] = {}
            for line in request.items.select_related("order_item"):
                variant_id = line.order_item.variant_id
                back[variant_id] = back.get(variant_id, 0) + line.quantity
            stock_restock(back)  # all rows at once, in lock order
        else:
            order = order_move(
                order.pk,
                OrderStatus.DELIVERED,
                actor,
                actor_id=actor_id,
                reason=decline_reason[:200],
                now=when,
            )
        return order
