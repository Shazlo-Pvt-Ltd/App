"""Pure: the order and payment states, and who may move an order from one to the next.

Nothing here touches a database or the clock. The services ask `check_transition` before every
status change, so the rules live in one place and a new caller cannot skip them.

    placed -> confirmed -> shipped -> delivered -> return_requested -> returned -> refunded
       \\          \\                                      |
        +-> cancelled <-+                                  +-> delivered   (return declined)

Terminal states (nothing leaves them): cancelled, refunded.
"""

import enum
from collections.abc import Mapping
from datetime import datetime, timedelta


class OrderStatus(enum.Enum):
    PLACED = "placed"
    CONFIRMED = "confirmed"
    SHIPPED = "shipped"
    DELIVERED = "delivered"
    CANCELLED = "cancelled"
    RETURN_REQUESTED = "return_requested"
    RETURNED = "returned"
    REFUNDED = "refunded"


class PaymentMethod(enum.Enum):
    COD = "cod"
    UPI_ON_DELIVERY = "upi_on_delivery"
    ONLINE = "online"


class PaymentStatus(enum.Enum):
    PENDING = "pending"
    PAID = "paid"
    FAILED = "failed"
    REFUNDED = "refunded"


class ReservationStatus(enum.Enum):
    HELD = "held"
    COMMITTED = "committed"
    RELEASED = "released"


class RefundStatus(enum.Enum):
    PENDING = "pending"  # asked for, money not yet sent back
    PROCESSED = "processed"
    FAILED = "failed"


class ReturnStatus(enum.Enum):
    REQUESTED = "requested"
    APPROVED = "approved"
    DECLINED = "declined"


class Actor(enum.Enum):
    CUSTOMER = "customer"
    VENDOR = "vendor"
    ADMIN = "admin"  # shazlo operations, acting through vendor-admin
    SYSTEM = "system"  # timers and the payment webhook


# (from, to) -> who may make that move.
_TRANSITIONS: Mapping[tuple[OrderStatus, OrderStatus], frozenset[Actor]] = {
    (OrderStatus.PLACED, OrderStatus.CONFIRMED): frozenset({Actor.VENDOR, Actor.ADMIN}),
    (OrderStatus.PLACED, OrderStatus.CANCELLED): frozenset(
        {Actor.CUSTOMER, Actor.VENDOR, Actor.ADMIN, Actor.SYSTEM}
    ),
    (OrderStatus.CONFIRMED, OrderStatus.SHIPPED): frozenset({Actor.VENDOR, Actor.ADMIN}),
    (OrderStatus.CONFIRMED, OrderStatus.CANCELLED): frozenset(
        {Actor.CUSTOMER, Actor.VENDOR, Actor.ADMIN}
    ),
    (OrderStatus.SHIPPED, OrderStatus.DELIVERED): frozenset({Actor.ADMIN}),
    (OrderStatus.DELIVERED, OrderStatus.RETURN_REQUESTED): frozenset({Actor.CUSTOMER}),
    (OrderStatus.RETURN_REQUESTED, OrderStatus.RETURNED): frozenset({Actor.VENDOR, Actor.ADMIN}),
    (OrderStatus.RETURN_REQUESTED, OrderStatus.DELIVERED): frozenset(
        {Actor.VENDOR, Actor.ADMIN}
    ),  # return declined
    (OrderStatus.RETURNED, OrderStatus.REFUNDED): frozenset({Actor.ADMIN, Actor.SYSTEM}),
}

TERMINAL = frozenset(
    status for status in OrderStatus if not any(src == status for src, _ in _TRANSITIONS)
)


class InvalidTransition(ValueError):
    """The move is not in the table, or this actor may not make it."""

    def __init__(self, source: OrderStatus, target: OrderStatus, actor: Actor) -> None:
        super().__init__(
            f"{actor.value} cannot move an order from {source.value} to {target.value}"
        )
        self.source, self.target, self.actor = source, target, actor


def next_statuses(source: OrderStatus, actor: Actor | None = None) -> frozenset[OrderStatus]:
    """Where an order in `source` may go next, for this actor or (if None) for anyone."""
    return frozenset(
        target
        for (src, target), actors in _TRANSITIONS.items()
        if src == source and (actor is None or actor in actors)
    )


def can_transition(source: OrderStatus, target: OrderStatus, actor: Actor) -> bool:
    return actor in _TRANSITIONS.get((source, target), frozenset())


def check_transition(source: OrderStatus, target: OrderStatus, actor: Actor) -> None:
    if not can_transition(source, target, actor):
        raise InvalidTransition(source, target, actor)


_PAYMENT_MOVES: frozenset[tuple[PaymentStatus, PaymentStatus]] = frozenset(
    {
        (PaymentStatus.PENDING, PaymentStatus.PAID),
        (PaymentStatus.PENDING, PaymentStatus.FAILED),
        (PaymentStatus.FAILED, PaymentStatus.PAID),  # the customer tries again and it works
        (PaymentStatus.PAID, PaymentStatus.REFUNDED),
    }
)


def can_move_payment(source: PaymentStatus, target: PaymentStatus) -> bool:
    """Money only goes forward: pending to paid or failed, paid to refunded. A refunded payment
    is final, and a paid one never goes back to pending."""
    return (source, target) in _PAYMENT_MOVES


# --- rules that depend on payment, not only on the status -----------------------------------


def can_confirm(method: PaymentMethod, payment_status: PaymentStatus) -> bool:
    """A vendor may confirm only an online order that has really been paid. Cash and UPI on
    delivery are paid later, so they can be confirmed straight away."""
    if method is PaymentMethod.ONLINE:
        return payment_status is PaymentStatus.PAID
    return True


def needs_refund_on_cancel(payment_status: PaymentStatus) -> bool:
    """Cancelling an order whose money was taken must send the money back."""
    return payment_status is PaymentStatus.PAID


def return_window_open(delivered_at: datetime, now: datetime, window_days: int) -> bool:
    """A return may be asked for up to `window_days` days after delivery, to the second.
    A product that does not allow returns has a window of 0 days, which is never open."""
    if window_days <= 0:
        return False
    return now <= delivered_at + timedelta(days=window_days)
