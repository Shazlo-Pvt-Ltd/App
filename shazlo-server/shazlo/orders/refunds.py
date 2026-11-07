"""Refunds: asking for one as an admin, and finishing one.

    refund_issue    an admin asks for money back (a return was approved, a goodwill refund)
    refund_process  the money has gone back (marked by an admin for cash and UPI, by the
                    provider's webhook for online): the refund is done, the payment is marked
                    refunded once everything paid has been returned, and an order whose return
                    was approved moves on to refunded.

Both lock the order first. Finishing the same refund twice changes nothing.
"""

import uuid
from datetime import datetime

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Order, Refund
from shazlo.orders.notifications import Kind, notify_after_commit
from shazlo.orders.outbox import outbox_add
from shazlo.orders.payments import refund_create, set_payment_status
from shazlo.orders.states import Actor, OrderStatus, PaymentStatus, RefundStatus
from shazlo.orders.transitions import order_move


def _not_found() -> ApplicationError:
    return ApplicationError("Not found", {"code": "not_found"})


def refund_issue(
    order_id: uuid.UUID,
    amount_paise: int,
    reason: str,
    *,
    actor: Actor = Actor.ADMIN,
    actor_id: uuid.UUID | None = None,
) -> Refund:
    """Ask for `amount_paise` back for this order. It starts pending."""
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(pk=order_id).first()
        if order is None:
            raise _not_found()
        return refund_create(order, amount_paise, reason, actor=actor)


def refund_process(
    refund_id: uuid.UUID,
    *,
    reference: str = "",
    provider_refund_id: str = "",
    actor: Actor = Actor.ADMIN,
    actor_id: uuid.UUID | None = None,
    now: datetime | None = None,
) -> Refund:
    """The money has gone back. Returns the refund. Doing it again returns it unchanged."""
    when = now or timezone.now()
    order_id = Refund.objects.filter(pk=refund_id).values_list("order_id", flat=True).first()
    if order_id is None:
        raise _not_found()
    with transaction.atomic():
        # The order first, then the refund: the order every other change to an order does.
        order = Order.objects.select_for_update().get(pk=order_id)
        refund = Refund.objects.select_for_update().select_related("payment").get(pk=refund_id)
        if RefundStatus(refund.status) is RefundStatus.PROCESSED:
            return refund
        if RefundStatus(refund.status) is not RefundStatus.PENDING:
            raise ApplicationError(
                "This refund cannot be completed",
                {"code": "refund_not_pending", "status": refund.status},
            )

        refund.status = RefundStatus.PROCESSED.value
        refund.processed_at = when
        refund.reference = reference.strip()[:80]
        refund.provider_refund_id = provider_refund_id
        refund.save()

        payment = refund.payment
        returned = (
            Refund.objects.filter(payment=payment, status=RefundStatus.PROCESSED.value).aggregate(
                total=Sum("amount_paise")
            )["total"]
            or 0
        )
        if returned >= payment.amount_paise:  # everything paid has gone back
            payment.status = PaymentStatus.REFUNDED.value
            payment.save(update_fields=["status", "updated_at"])
            set_payment_status(order, PaymentStatus.REFUNDED)
        order.version += 1
        order.save(update_fields=["payment_status", "version", "updated_at"])
        outbox_add(
            order,
            "payment.refunded",
            extra={"refund_id": str(refund.pk), "amount_paise": refund.amount_paise},
        )

        if OrderStatus(order.status) is OrderStatus.RETURNED:
            # The returned goods have been paid for in full: the order is complete (and the move
            # to refunded tells the customer).
            order_move(order.pk, OrderStatus.REFUNDED, actor, actor_id=actor_id, now=when)
        else:
            notify_after_commit(order, Kind.REFUND_SENT)  # for example a cancelled paid order
        return refund
