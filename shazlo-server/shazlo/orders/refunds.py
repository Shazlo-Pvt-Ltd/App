"""Refunds: asking for one as an admin, and finishing one.

    refund_issue    an admin asks for money back (a return was approved, a goodwill refund)
    refund_process  the money has gone back (marked by an admin for cash and UPI, by the
                    provider's webhook for online): the refund is done, the payment is marked
                    refunded once everything paid has been returned, and an order whose return
                    was approved moves on to refunded.

Both lock the order first. Finishing the same refund twice changes nothing.
"""

import logging
import uuid
from datetime import datetime

from django.db import transaction
from django.db.models import Exists, F, OuterRef, QuerySet, Sum
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Order, Payment, Refund, ReturnItem
from shazlo.orders.notifications import Kind, notify_after_commit
from shazlo.orders.outbox import outbox_add
from shazlo.orders.payments import (
    SECOND_PAYMENT,
    is_of_second_payment,
    refund_create,
    refund_second_payment,
    set_payment_status,
)
from shazlo.orders.states import Actor, OrderStatus, PaymentStatus, RefundStatus
from shazlo.orders.transitions import order_move

logger = logging.getLogger(__name__)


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
        if _stuck_second_payment_refunds(order).exists():
            # refund_create takes money out of the payment that counts. A "replacement" for a
            # second payment's refund would refund the order itself and leave the second charge.
            raise ApplicationError(
                "A second payment's refund failed: send that one again first",
                {"code": "second_payment_refund_failed"},
            )
        return refund_create(order, amount_paise, reason, actor=actor)


def _stuck_second_payment_refunds(order: Order) -> QuerySet[Refund]:
    """This order's failed refunds of a second payment that have not been sent again."""
    sent_again = Refund.objects.filter(
        payment=OuterRef("payment"),
        status__in=[RefundStatus.PENDING.value, RefundStatus.PROCESSED.value],
    )
    return Refund.objects.filter(
        order=order,
        status=RefundStatus.FAILED.value,
        reason=SECOND_PAYMENT,
        requested_by=Actor.SYSTEM.value,
    ).exclude(Exists(sent_again))


def refund_second_payment_again(refund_id: uuid.UUID) -> Refund:
    """Send back a second payment whose first refund failed, out of that same payment."""
    order_id = Refund.objects.filter(pk=refund_id).values_list("order_id", flat=True).first()
    if order_id is None:
        raise _not_found()
    with transaction.atomic():
        order = Order.objects.select_for_update().get(pk=order_id)  # the order first
        if not _stuck_second_payment_refunds(order).filter(pk=refund_id).exists():
            raise ApplicationError(
                "This is not a failed refund of a second payment", {"code": "refund_not_failed"}
            )
        refund = Refund.objects.select_related("payment").get(pk=refund_id)
        return refund_second_payment(order, refund.payment)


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
        status = RefundStatus(refund.status)
        if status is RefundStatus.PROCESSED:
            return refund
        # A failed refund that the provider now confirms did go out: record it. Without the
        # provider's confirmation a failed one stays failed.
        confirmed = bool(provider_refund_id)
        if status is not RefundStatus.PENDING and not (status is RefundStatus.FAILED and confirmed):
            raise ApplicationError(
                "This refund cannot be completed",
                {"code": "refund_not_pending", "status": refund.status},
            )
        if refund.payment.provider and not confirmed:
            # An online refund is sent by the provider and finished by its webhook. Marking it
            # done by hand would stop it being sent, and no money would go back.
            raise ApplicationError(
                "An online refund is completed by the payment provider",
                {"code": "refund_sent_by_provider"},
            )

        refund.status = RefundStatus.PROCESSED.value
        refund.processed_at = when
        refund.reference = reference.strip()[:80]
        refund.provider_refund_id = provider_refund_id or refund.provider_refund_id
        refund.save()

        payment = refund.payment
        if is_of_second_payment(refund):  # it says nothing about the money of the order itself
            notify_after_commit(order, Kind.REFUND_SENT)
            return refund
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
            when=when,
            extra={
                "order_ids": [str(order.pk)],
                "refund_id": str(refund.pk),
                "amount_paise": refund.amount_paise,
            },
        )

        if OrderStatus(order.status) is OrderStatus.RETURNED and _returned_goods_paid_back(
            order, payment
        ):
            # The returned goods have been paid for: the order is complete (and the move to
            # refunded tells the customer).
            order_move(order.pk, OrderStatus.REFUNDED, actor, actor_id=actor_id, now=when)
        else:
            # A partial refund of a return, or a refund for a cancelled paid order.
            notify_after_commit(order, Kind.REFUND_SENT)
        return refund


def refund_fail(refund_id: uuid.UUID, *, provider_refund_id: str = "") -> Refund:
    """The provider could not send this refund (for example the customer's bank account is
    closed). A pending refund becomes failed, which frees its amount for a replacement
    (refund_issue); a person has to issue one, so the sweep keeps reporting it until they do.
    A refund already processed or failed is returned unchanged."""
    order_id = Refund.objects.filter(pk=refund_id).values_list("order_id", flat=True).first()
    if order_id is None:
        raise _not_found()
    with transaction.atomic():
        Order.objects.select_for_update().get(pk=order_id)  # the order first, as everywhere
        refund = Refund.objects.select_for_update().get(pk=refund_id)
        if refund.status != RefundStatus.PENDING.value:
            return refund
        refund.status = RefundStatus.FAILED.value
        if provider_refund_id and not refund.provider_refund_id:
            refund.provider_refund_id = provider_refund_id
        refund.save(update_fields=["status", "provider_refund_id", "updated_at"])
        if is_of_second_payment(refund):
            logger.error(
                "refund %s of a second payment failed: send it again from the admin (Refunds)",
                refund.pk,
            )
        else:
            logger.error("refund %s failed at the provider: issue a replacement", refund.pk)
        return refund


def _returned_goods_paid_back(order: Order, payment: Payment) -> bool:
    """Has at least the value of the returned goods gone back to the customer, out of the payment
    for them? A small goodwill refund must not close a return whose goods are still owed for."""
    owed = (
        ReturnItem.objects.filter(
            return_request__order=order, return_request__status="approved"
        ).aggregate(total=Sum(F("order_item__line_total_paise")))["total"]
        or 0
    )
    paid_back = (
        Refund.objects.filter(payment=payment, status=RefundStatus.PROCESSED.value).aggregate(
            total=Sum("amount_paise")
        )["total"]
        or 0
    )
    return int(paid_back) >= int(owed)


def order_close_returned(
    order_id: uuid.UUID,
    *,
    actor: Actor = Actor.ADMIN,
    actor_id: uuid.UUID | None = None,
    note: str = "",
    now: datetime | None = None,
) -> Order:
    """Close a returned order when there is no money to send back: a cash order whose cash was
    never recorded as collected, or one refunded before the return was approved. Without this such
    an order would sit in `returned` for ever, because only a finished refund moves it on.

    Refused (refund_due) while paid money is still owed back: refund it instead. Repeating it
    on a closed order changes nothing. The customer is told nothing: a refund they had was
    announced when it was sent, and "your refund has been sent" would not be true now.
    """
    when = now or timezone.now()
    with transaction.atomic():
        order = Order.objects.select_for_update().filter(pk=order_id).first()
        if order is None:
            raise _not_found()
        if OrderStatus(order.status) is OrderStatus.REFUNDED:
            return order
        if OrderStatus(order.status) is not OrderStatus.RETURNED:
            raise ApplicationError(
                "Only a returned order can be closed this way",
                {"code": "invalid_transition", "from": order.status, "to": "refunded"},
            )
        payment = Payment.objects.filter(order=order, status=PaymentStatus.PAID.value).first()
        if payment is not None and not _returned_goods_paid_back(order, payment):
            raise ApplicationError(
                "Money is still owed back for this return", {"code": "refund_due"}
            )
        return order_move(
            order.pk,
            OrderStatus.REFUNDED,
            actor,
            actor_id=actor_id,
            reason=note,
            quiet=True,
            now=when,
        )
