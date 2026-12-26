"""Changing an order's status: the only place it happens.

Every move goes through `order_move`, which, inside one transaction:

    1. locks the order row            two changes to one order take turns
    2. checks who may do it           the table in states.py (check_transition)
    3. does what the new state needs  cancel frees the stock and refunds money already paid,
                                      ship takes the stock off the shelf
    4. stamps the order               timestamps, who and why, version + 1
    5. writes the history and the outbox fact

Because the order row is locked first and the current status is read after the lock, a timer that
cancels an unconfirmed order and a vendor who confirms it at the same moment cannot both win:
the second one finds the status the first one left, and either fails the rules or does nothing.

Asking for the state the order is already in is not an error: it returns the order unchanged, so
a retry after a dropped connection (or a command sent twice) is safe.

The vendor and admin actions below (confirm, ship, deliver, cancel) are plain functions. The
signed /internal/v1 endpoints that vendor-admin calls arrive in phase 6 and simply call these.
"""

import uuid
from datetime import datetime

from django.db import transaction
from django.utils import timezone

from shazlo.catalog.selectors import vendor_ids_blocked
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.errors import vendor_not_approved
from shazlo.orders.inventory import stock_commit, stock_release
from shazlo.orders.models import Order, OrderStatusEvent
from shazlo.orders.notifications import Kind, notify_after_commit
from shazlo.orders.outbox import outbox_add
from shazlo.orders.payments import refund_for_cancelled_order
from shazlo.orders.states import (
    Actor,
    InvalidTransition,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    can_confirm,
    check_transition,
)
from shazlo.users.models import User

MAX_REASON_LENGTH = 200

# What the customer is told when an order makes each move. A move not listed says nothing.
_NOTIFY: dict[tuple[OrderStatus, OrderStatus], Kind] = {
    (OrderStatus.PLACED, OrderStatus.CONFIRMED): Kind.CONFIRMED,
    (OrderStatus.CONFIRMED, OrderStatus.SHIPPED): Kind.SHIPPED,
    (OrderStatus.SHIPPED, OrderStatus.DELIVERED): Kind.DELIVERED,
    (OrderStatus.PLACED, OrderStatus.CANCELLED): Kind.CANCELLED,
    (OrderStatus.CONFIRMED, OrderStatus.CANCELLED): Kind.CANCELLED,
    (OrderStatus.DELIVERED, OrderStatus.RETURN_REQUESTED): Kind.RETURN_REQUESTED,
    (OrderStatus.RETURN_REQUESTED, OrderStatus.RETURNED): Kind.RETURN_APPROVED,
    (OrderStatus.RETURN_REQUESTED, OrderStatus.DELIVERED): Kind.RETURN_DECLINED,
    (OrderStatus.RETURNED, OrderStatus.REFUNDED): Kind.REFUND_SENT,
}


def _not_found() -> ApplicationError:
    return ApplicationError("Not found", {"code": "not_found"})


def order_move(
    order_id: uuid.UUID,
    to: OrderStatus,
    actor: Actor,
    *,
    actor_id: uuid.UUID | None = None,
    reason: str = "",
    customer_id: uuid.UUID | None = None,
    vendor_id: uuid.UUID | None = None,
    courier: str = "",
    tracking_ref: str = "",
    refused_code: str = "invalid_transition",
    only_from: OrderStatus | None = None,
    only_if_unpaid: bool = False,
    quiet: bool = False,
    now: datetime | None = None,
) -> Order:
    """Move an order to `to`, as `actor`. Returns the order.

    `customer_id` / `vendor_id`, when given, must match the order's: a mismatch looks exactly
    like a missing order. `refused_code` is the error code when the rules refuse the move.
    `only_from` refuses the move unless the order is in that state (checked under the lock), for
    a command that means one particular move. `only_if_unpaid` refuses it once the order's money
    has arrived (checked under the lock: a payment recorded a moment ago wins). `quiet` tells the
    customer nothing.
    """
    reason = reason.strip()
    if len(reason) > MAX_REASON_LENGTH:
        raise ApplicationError(
            "Reason is too long",
            {"code": "validation_error", "fields": {"reason": f"At most {MAX_REASON_LENGTH}"}},
        )
    when = now or timezone.now()
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(pk=order_id).first()
        if order is None:
            raise _not_found()
        if customer_id is not None and order.customer_id != customer_id:
            raise _not_found()
        if vendor_id is not None and order.vendor_id != vendor_id:
            raise _not_found()

        current = OrderStatus(order.status)
        if current is to:
            return order  # already there: a repeat changes nothing
        try:
            if only_from is not None and current is not only_from:
                raise InvalidTransition(current, to, actor)
            if only_if_unpaid and PaymentStatus(order.payment_status) not in (
                PaymentStatus.PENDING,
                PaymentStatus.FAILED,
            ):
                raise InvalidTransition(current, to, actor)
            check_transition(current, to, actor)
        except InvalidTransition:
            raise ApplicationError(
                "This order cannot be changed that way now",
                {"code": refused_code, "from": current.value, "to": to.value},
            ) from None
        if to is OrderStatus.CONFIRMED and order.vendor_id in vendor_ids_blocked([order.vendor_id]):
            # Only taking on new work is refused: shipping, cancelling and returns still work, so
            # a suspension never traps a customer's order.
            raise vendor_not_approved()
        if to is OrderStatus.CONFIRMED and not can_confirm(
            PaymentMethod(order.payment_method), PaymentStatus(order.payment_status)
        ):
            raise ApplicationError(
                "An online order must be paid before it is confirmed", {"code": "payment_pending"}
            )

        _apply(order, to, actor, reason, when, courier, tracking_ref)
        order.status = to.value
        order.version += 1
        order.save()
        OrderStatusEvent.objects.create(
            order=order,
            from_status=current.value,
            to_status=to.value,
            actor_type=actor.value,
            actor_id=actor_id,
            reason=reason,
        )
        outbox_add(
            order,
            "order.status_changed",
            when=when,
            extra={"from_status": current.value, "to_status": to.value, "reason": reason},
        )
        kind = _NOTIFY.get((current, to))
        if kind is not None and not quiet:
            notify_after_commit(order, kind)
        return order


def _apply(
    order: Order,
    to: OrderStatus,
    actor: Actor,
    reason: str,
    when: datetime,
    courier: str,
    tracking_ref: str,
) -> None:
    """The side effects and timestamps of entering a state."""
    if to is OrderStatus.CONFIRMED:
        order.confirmed_at = when
    elif to is OrderStatus.SHIPPED:
        order.shipped_at = when
        order.courier, order.tracking_ref = courier[:MAX_COURIER], tracking_ref[:MAX_TRACKING_REF]
        stock_commit(order)  # the goods have left: off the shelf for good
    elif to is OrderStatus.DELIVERED:
        if order.delivered_at is None:  # a declined return brings it back here: keep the first
            order.delivered_at = when
    elif to is OrderStatus.CANCELLED:
        order.cancelled_at = when
        order.cancelled_by = actor.value
        order.cancel_reason = reason
        stock_release(order)  # the held units go back on sale
        refund_for_cancelled_order(order)  # money already taken goes back, in full


# --- the customer ---------------------------------------------------------------------------


def order_cancel(user: User, order_id: uuid.UUID, reason: str = "") -> Order:
    """The customer cancels their own order, while it is still placed or confirmed."""
    return order_move(
        order_id,
        OrderStatus.CANCELLED,
        Actor.CUSTOMER,
        actor_id=user.pk,
        reason=reason,
        customer_id=user.pk,
        refused_code="not_cancellable",
    )


# --- vendor and admin (called by the internal endpoints in phase 6) --------------------------


def order_confirm(
    order_id: uuid.UUID,
    *,
    actor: Actor = Actor.VENDOR,
    actor_id: uuid.UUID | None = None,
    vendor_id: uuid.UUID | None = None,
) -> Order:
    return order_move(
        order_id, OrderStatus.CONFIRMED, actor, actor_id=actor_id, vendor_id=vendor_id
    )


def order_ship(
    order_id: uuid.UUID,
    *,
    actor: Actor = Actor.VENDOR,
    actor_id: uuid.UUID | None = None,
    vendor_id: uuid.UUID | None = None,
    courier: str = "",
    tracking_ref: str = "",
) -> Order:
    return order_move(
        order_id,
        OrderStatus.SHIPPED,
        actor,
        actor_id=actor_id,
        vendor_id=vendor_id,
        courier=courier,
        tracking_ref=tracking_ref,
    )


def order_deliver(
    order_id: uuid.UUID, *, actor_id: uuid.UUID | None = None, note: str = ""
) -> Order:
    """Operations marks the order delivered, after the courier confirms. Only a shipped order
    moves: the same command sent again after the customer asked for a return must not take the
    order back to delivered (that move means "return declined", and is return_decide's)."""
    return order_move(
        order_id,
        OrderStatus.DELIVERED,
        Actor.ADMIN,
        actor_id=actor_id,
        reason=note,
        only_from=OrderStatus.SHIPPED,
    )


def order_cancel_by(
    order_id: uuid.UUID,
    *,
    actor: Actor,
    reason: str,
    actor_id: uuid.UUID | None = None,
    vendor_id: uuid.UUID | None = None,
    only_if_unpaid: bool = False,
) -> Order:
    """A vendor, an admin or a timer cancels an order, always with a reason. `only_if_unpaid`
    (the unpaid-online timer) refuses if the money has arrived since the order was looked at."""
    if actor is Actor.CUSTOMER:
        raise ValueError("a customer cancels through order_cancel")
    if not reason.strip():
        raise ApplicationError(
            "A reason is needed",
            {"code": "validation_error", "fields": {"reason": "Say why it is cancelled"}},
        )
    return order_move(
        order_id,
        OrderStatus.CANCELLED,
        actor,
        actor_id=actor_id,
        reason=reason,
        vendor_id=vendor_id,
        only_if_unpaid=only_if_unpaid,
    )


MAX_COURIER = 60  # the length of Order.courier
MAX_TRACKING_REF = 80  # the length of Order.tracking_ref
# The orders on which the courier can be recorded: after the vendor confirmed, until delivery.
_DELIVERY_DETAIL_STATUSES = (OrderStatus.CONFIRMED, OrderStatus.SHIPPED)


def order_set_delivery_details(order_id: uuid.UUID, courier: str, tracking_ref: str) -> Order:
    """Operations records who is carrying an order and its tracking number.

    Allowed while the order is confirmed or shipped, and repeatable. It is not a status change
    and not part of what the vendor-admin service is told about an order, so it raises no event
    and leaves the version alone (a version that runs ahead of its events makes the two services
    think something was missed). A value too long for its field is refused, not cut short.
    """
    courier, tracking_ref = courier.strip(), tracking_ref.strip()
    too_long = {
        name: f"At most {limit} characters"
        for name, value, limit in (
            ("courier", courier, MAX_COURIER),
            ("trackingRef", tracking_ref, MAX_TRACKING_REF),
        )
        if len(value) > limit
    }
    if too_long:
        raise ApplicationError(
            "Courier details are too long", {"code": "validation_error", "fields": too_long}
        )
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(pk=order_id).first()
        if order is None:
            raise _not_found()
        if OrderStatus(order.status) not in _DELIVERY_DETAIL_STATUSES:
            raise ApplicationError(
                "Courier details can be recorded only for a confirmed or shipped order",
                {"code": "invalid_transition", "from": order.status},
            )
        order.courier, order.tracking_ref = courier, tracking_ref
        order.save(update_fields=["courier", "tracking_ref", "updated_at"])
        return order
