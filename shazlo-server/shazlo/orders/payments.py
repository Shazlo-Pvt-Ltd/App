"""Payments and refunds: recording money that came in, and money that must go back.

Cash and UPI on delivery: an admin marks the payment collected once the order has been
delivered (`payment_collect`). Online payments are recorded by the provider's webhook (a later
checkpoint). Either way an order has at most one payment that counts as paid, and its
payment_status only moves forward (states.can_move_payment).

Refunds: `refund_create` asks for money back, never more than was paid minus what is already
being refunded. It is created pending; marking it processed (refunds.py) finishes it. Cancelling
an order that was paid creates the full refund automatically.

Every function here changes an order, so it locks the order row first, like every other change
to an order. This module must not import transitions.py (which imports it for cancellations);
the steps that also move the order's status are in refunds.py.
"""

import uuid
from datetime import datetime
from typing import Any

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Order, Payment, Refund
from shazlo.orders.outbox import outbox_add
from shazlo.orders.states import (
    Actor,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    RefundStatus,
    can_move_payment,
    needs_refund_on_cancel,
)

MAX_REFERENCE_LENGTH = 80
MAX_REASON_LENGTH = 300

# An admin can mark cash or UPI collected once the order has been delivered, also while a return
# is being dealt with (the money was handed over at the door).
SECOND_PAYMENT = "The order was already paid"  # the reason of such a refund
COLLECTABLE = frozenset({OrderStatus.DELIVERED, OrderStatus.RETURN_REQUESTED, OrderStatus.RETURNED})


def _not_found() -> ApplicationError:
    return ApplicationError("Not found", {"code": "not_found"})


def set_payment_status(order: Order, target: PaymentStatus) -> None:
    """Move the order's payment status forward, or refuse. The caller saves the order."""
    current = PaymentStatus(order.payment_status)
    if current is target:
        return
    if not can_move_payment(current, target):
        raise ApplicationError(
            "The payment cannot change that way",
            {"code": "invalid_payment_state", "from": current.value, "to": target.value},
        )
    order.payment_status = target.value


def _locked_order(order_id: uuid.UUID) -> Order:
    order = Order.objects.select_for_update().filter(pk=order_id).first()
    if order is None:
        raise _not_found()
    return order


def payment_collect(
    order_id: uuid.UUID,
    amount_paise: int,
    reference: str = "",
    *,
    actor: Actor = Actor.ADMIN,
    actor_id: uuid.UUID | None = None,
    now: datetime | None = None,
) -> Order:
    """Operations marks the cash or UPI on delivery collected. The amount must be exactly the
    order total. Marking it again with the same amount is fine and changes nothing."""
    reference = reference.strip()
    if len(reference) > MAX_REFERENCE_LENGTH:
        raise ApplicationError(
            "Reference is too long",
            {
                "code": "validation_error",
                "fields": {"reference": f"At most {MAX_REFERENCE_LENGTH}"},
            },
        )
    when = now or timezone.now()
    with transaction.atomic():
        order = _locked_order(order_id)
        method = PaymentMethod(order.payment_method)
        if method is PaymentMethod.ONLINE:
            raise ApplicationError(
                "An online payment is recorded by the payment provider",
                {"code": "online_payment"},
            )
        if OrderStatus(order.status) not in COLLECTABLE:
            raise ApplicationError(
                "Payment is collected when the order is delivered",
                {"code": "not_delivered", "status": order.status},
            )
        if amount_paise != order.total_paise:
            raise ApplicationError(
                "The amount is not the order total",
                {"code": "amount_mismatch", "expected": order.total_paise},
            )
        paid = Payment.objects.filter(order=order, status=PaymentStatus.PAID.value).first()
        if paid is not None:
            return order  # already recorded: a repeat changes nothing
        set_payment_status(order, PaymentStatus.PAID)
        payment = Payment.objects.create(
            order=order,
            method=method.value,
            amount_paise=amount_paise,
            status=PaymentStatus.PAID.value,
            captured_at=when,
            reference=reference,
        )
        order.version += 1
        order.save(update_fields=["payment_status", "version", "updated_at"])
        outbox_add(
            order,
            "payment.captured",
            when=when,
            extra={
                "order_ids": [str(order.pk)],
                "payment_id": str(payment.pk),
                "amount_paise": amount_paise,
                "reference": reference,
            },
        )
        return order


def _refundable(payment: Payment) -> int:
    """What can still be asked back: what was paid, minus refunds pending or already done."""
    taken = (
        Refund.objects.filter(
            payment=payment, status__in=[RefundStatus.PENDING.value, RefundStatus.PROCESSED.value]
        ).aggregate(total=Sum("amount_paise"))["total"]
        or 0
    )
    return payment.amount_paise - int(taken)


def refund_create(
    order: Order,
    amount_paise: int,
    reason: str,
    *,
    actor: Actor,
    extra: dict[str, Any] | None = None,
) -> Refund:
    """Ask for money back. `order` must be locked by the caller (this runs inside its change).

    Raises nothing_to_refund if no payment counts as paid, and refund_too_large if the amount is
    more than is still refundable.
    """
    reason = reason.strip()
    if len(reason) > MAX_REASON_LENGTH:
        raise ApplicationError(
            "Reason is too long",
            {"code": "validation_error", "fields": {"reason": f"At most {MAX_REASON_LENGTH}"}},
        )
    payment = (
        Payment.objects.select_for_update()
        .filter(order=order, status=PaymentStatus.PAID.value)
        .first()
    )
    if payment is None:
        raise ApplicationError("Nothing was paid for this order", {"code": "nothing_to_refund"})
    if amount_paise <= 0:
        raise ApplicationError(
            "The refund must be more than zero",
            {"code": "validation_error", "fields": {"amountPaise": "Use a positive amount"}},
        )
    refundable = _refundable(payment)
    if amount_paise > refundable:
        raise ApplicationError(
            "That is more than can still be refunded",
            {"code": "refund_too_large", "refundable": refundable},
        )
    refund = Refund.objects.create(
        payment=payment,
        order=order,
        amount_paise=amount_paise,
        reason=reason,
        requested_by=actor.value,
    )
    if payment.provider:  # an online payment: the provider sends the money back
        _send_online_refund_after_commit(refund)
    return refund


def is_of_second_payment(refund: Refund) -> bool:
    """Does this send back a payment that never counted (refund_second_payment)?"""
    return refund.reason == SECOND_PAYMENT and refund.requested_by == Actor.SYSTEM.value


def refund_second_payment(order: Order, payment: Payment) -> Refund:
    """Send back all of an online payment that arrived for an order already paid. `order` must be
    locked by the caller. It does not touch what the order itself still has to be refunded."""
    refund = Refund.objects.create(
        payment=payment,
        order=order,
        amount_paise=payment.amount_paise,
        reason=SECOND_PAYMENT,
        requested_by=Actor.SYSTEM.value,
    )
    _send_online_refund_after_commit(refund)
    return refund


def _send_online_refund_after_commit(refund: Refund) -> None:
    # robust: if queueing fails (the broker is down) the error is logged and the refund stays
    # pending for the sweep (online.resend_pending_refunds) to send; the commit is not broken.
    transaction.on_commit(lambda: _send_online_refund_later(refund.pk), robust=True)


def _send_online_refund_later(refund_id: uuid.UUID) -> None:
    from shazlo.orders.tasks import send_online_refund  # tasks import this module's callers

    send_online_refund.delay(str(refund_id))


def refund_for_cancelled_order(order: Order) -> Refund | None:
    """Called when an order is cancelled (locked by the caller): if its money was taken, send
    all of it back. Returns the refund, or None if nothing was paid."""
    if not needs_refund_on_cancel(PaymentStatus(order.payment_status)):
        return None
    payment = Payment.objects.filter(order=order, status=PaymentStatus.PAID.value).first()
    if payment is None:
        return None
    remaining = _refundable(payment)
    if remaining <= 0:
        return None
    return refund_create(order, remaining, "The order was cancelled", actor=Actor.SYSTEM)
