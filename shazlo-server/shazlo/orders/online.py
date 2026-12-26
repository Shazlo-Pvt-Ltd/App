"""Online payment with Razorpay, behind the ONLINE_PAYMENTS_ENABLED switch (off by default).

The flow, in order:

  1. orderPlace places the orders as usual (stock held, unpaid, expiring in 15 minutes).
  2. online_payment_start creates ONE Razorpay order for the whole checkout (the total of all the
     vendor orders) and stores a pending Payment row per order, all with that provider order id.
     If Razorpay cannot be reached the orders are cancelled at once, the stock freed and the items
     put back in the bag, so the customer is never left with held stock and nothing to pay.
     When one order of the checkout was cancelled before it was paid, the rest get a Razorpay
     order of their own. The first one cannot be withdrawn: money that arrives on both is kept
     once and sent back once.
  3. The customer pays in Razorpay's checkout. Razorpay tells us with a signed webhook.
  4. payment.captured marks every order of the checkout paid. A capture that arrives for an
     order already cancelled (the timer was faster) is recorded and refunded in full, and logged
     as an error so someone looks. A captured amount that is not the sum we asked for is not
     accepted at all.
  5. Refunds for online payments are sent to Razorpay by a Celery task after the commit, and
     finished by the refund.processed webhook.

Only the webhook (or the late-capture check) marks an order paid: the app saying "I paid" never
does. Every webhook is stored by its event id first, so a replay changes nothing.
"""

import logging
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Exists, OuterRef, Q, QuerySet
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.integrations.razorpay import (
    RazorpayNotConfigured,
    RazorpayRejected,
    RazorpayUnavailable,
    get_razorpay_client,
    online_payments_ready,
)
from shazlo.orders.inventory import stock_lock
from shazlo.orders.models import Order, OrderItem, Payment, Refund, WebhookEvent
from shazlo.orders.notifications import Kind, notify_after_commit
from shazlo.orders.outbox import outbox_add
from shazlo.orders.payments import (
    refund_create,
    refund_second_payment,
    set_payment_status,
)
from shazlo.orders.refunds import refund_fail, refund_process
from shazlo.orders.services import cart_put_back
from shazlo.orders.states import (
    Actor,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    RefundStatus,
)
from shazlo.orders.transitions import order_cancel_by
from shazlo.users.models import User

logger = logging.getLogger(__name__)

PROVIDER = "razorpay"

# A worker sending a refund to Razorpay claims it for this long. A claim older than this belongs
# to a worker that died, and the refund may be sent again (after asking Razorpay if it already was).
REFUND_CLAIM_LEASE = timedelta(minutes=5)
UNRECONCILED_OUTCOMES = ("amount_mismatch", "unknown_payment", "second_payment", "malformed")
BATCH = 100
NOT_STARTED = "Online payment could not be started"  # the cancel reason, see _give_up


@dataclass(frozen=True)
class PaymentIntentData:
    """What the app needs to open Razorpay's checkout."""

    provider: str
    razorpay_order_id: str
    amount_paise: int
    key_id: str


def _unavailable() -> ApplicationError:
    return ApplicationError(
        "Online payment is not available right now, please try again",
        {"code": "payment_unavailable"},
    )


# --- starting a payment -------------------------------------------------------------------


def online_payment_start(orders: list[Order]) -> PaymentIntentData | None:
    """The Razorpay order for what is still to be paid of these orders (one checkout), created
    once.

    Returns None when there is nothing to pay: they are not online orders, or were cancelled, or
    are already paid. An attempt that failed can be tried again on the same Razorpay order, so
    that still returns the intent. Calling again returns the same intent without a second order,
    unless one of the orders was cancelled in between: then the amount is another one.

    Raises payment_unavailable when Razorpay cannot be asked. If this was the first try, the
    orders are cancelled and their items are back in the bag, and asking again gives the same
    answer: the customer checks out again.

    One start at a time per person: the person's row is locked while Razorpay is asked, which is a
    deliberate exception to "no network call while holding a lock". Without it an app retry that
    arrives while the first request waits for Razorpay would make a second Razorpay order and a
    second set of payments for the same orders. The only thing it holds up is that same person's
    own concurrent changes, for at most Razorpay's timeout (twice, after an order was cancelled).
    """
    with transaction.atomic():
        user = User.objects.select_for_update(no_key=True).get(pk=orders[0].customer_id)
        fresh = list(Order.objects.filter(pk__in=[o.pk for o in orders]).order_by("pk"))
        to_pay = [
            o
            for o in fresh
            if o.payment_method == PaymentMethod.ONLINE.value
            and o.status == OrderStatus.PLACED.value
            and o.payment_status in (PaymentStatus.PENDING.value, PaymentStatus.FAILED.value)
        ]
        if to_pay:
            intent = _intent(user, to_pay)
        elif any(o.cancel_reason == NOT_STARTED for o in fresh):
            intent = "unavailable"  # an earlier try gave up: say so again
        else:
            return None
    # Raised outside the transaction, so that giving up is kept.
    if intent == "unavailable":
        raise _unavailable()
    return intent


def _intent(user: User, orders: list[Order]) -> PaymentIntentData | Literal["unavailable"] | None:
    """The payment for exactly these orders: the one they have, or a new one. The person is
    locked by the caller."""
    total = sum(o.total_paise for o in orders)
    started = _started(orders)
    for provider_order_id, covers in started.items():
        if covers == {o.pk for o in orders}:
            return PaymentIntentData(PROVIDER, provider_order_id, total, settings.RAZORPAY_KEY_ID)
    group_id = orders[0].checkout_group_id
    try:
        # Razorpay refuses a second payment on one of its orders, but not on another order: make
        # sure an earlier one was not paid before asking for the money again.
        if started and late_capture_found(orders[0]):
            return None
        if not online_payments_ready():  # switched off: no new Razorpay orders
            raise RazorpayNotConfigured("online payments are switched off")
        provider_order = get_razorpay_client().create_order(
            total,
            receipt=f"{group_id}-{len(started) + 1}" if started else str(group_id),
            notes={
                "checkout_group_id": str(group_id),
                "orders": ",".join(o.number for o in orders),
            },
        )
    except (RazorpayNotConfigured, RazorpayUnavailable, RazorpayRejected):
        logger.error("could not start an online payment for checkout %s", group_id, exc_info=True)
        # With an earlier payment open, money may still arrive: the unpaid timer ends these
        # orders, once Razorpay says they were not paid.
        if not started:
            _give_up(user, orders)
        return "unavailable"
    for order in orders:
        Payment.objects.create(
            order=order,
            method=PaymentMethod.ONLINE.value,
            provider=PROVIDER,
            provider_order_id=provider_order.id,
            amount_paise=order.total_paise,
            status=PaymentStatus.PENDING.value,
        )
    return PaymentIntentData(PROVIDER, provider_order.id, total, settings.RAZORPAY_KEY_ID)


def _started(orders: list[Order]) -> dict[str, set[uuid.UUID]]:
    """The Razorpay orders these orders have, oldest first, each with every order it is for."""
    mine = Payment.objects.filter(order__in=orders, provider=PROVIDER).exclude(provider_order_id="")
    covers: dict[str, set[uuid.UUID]] = {}
    for provider_order_id, order_id in (
        Payment.objects.filter(
            provider=PROVIDER, provider_order_id__in=mine.values("provider_order_id")
        )
        .order_by("created_at", "pk")
        .values_list("provider_order_id", "order_id")
    ):
        covers.setdefault(provider_order_id, set()).add(order_id)
    return covers


def _give_up(user: User, orders: list[Order]) -> None:
    """Free the stock now rather than leave it held for 15 minutes with nothing to pay, and put
    the items back in the bag that placing the orders emptied. All of it or nothing."""
    items = list(OrderItem.objects.filter(order__in=orders))
    if user.is_active and user.deleted_at is None:
        cart_put_back(user, items)
    # Locks are taken as everywhere else: the cart, the orders, then the stock of all of them at
    # once. Cancelling one order after the other would lock stock out of order.
    list(Order.objects.select_for_update().filter(pk__in=[o.pk for o in orders]).order_by("pk"))
    stock_lock(item.variant_id for item in items)
    for order in orders:
        order_cancel_by(order.pk, actor=Actor.SYSTEM, reason=NOT_STARTED)


# --- what is stored of Razorpay's messages --------------------------------------------------

# What support and a dispute need from a Razorpay entity. Razorpay also sends the payer's email,
# phone, UPI id and card holder, which Core never uses, so they are never stored.
_KEPT_FIELDS = frozenset(
    [
        "acquirer_data",
        "amount",
        "amount_refunded",
        "bank",
        "captured",
        "created_at",
        "currency",
        "entity",
        "error_code",
        "error_description",
        "error_reason",
        "error_source",
        "error_step",
        "fee",
        "id",
        "method",
        "notes",
        "order_id",
        "payment_id",
        "receipt",
        "refund_status",
        "speed_processed",
        "status",
        "tax",
        "wallet",
    ]
)


def _kept(entity: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in entity.items() if key in _KEPT_FIELDS}


def _without_payer(payload: dict[str, Any]) -> dict[str, Any]:
    """A webhook as it is stored: its envelope, and each entity cut to the fields above."""
    envelope = ("account_id", "contains", "created_at", "entity", "event")
    stored = {key: payload[key] for key in envelope if key in payload}
    wrapped = payload.get("payload")
    if isinstance(wrapped, dict):
        stored["payload"] = {
            kind: {"entity": _kept(value["entity"])}
            for kind, value in wrapped.items()
            if isinstance(value, dict) and isinstance(value.get("entity"), dict)
        }
    return stored


# --- money arriving -----------------------------------------------------------------------


def payment_captured(
    provider_order_id: str,
    provider_payment_id: str,
    amount_paise: int,
    raw: dict[str, Any],
    *,
    now: datetime | None = None,
) -> str:
    """Razorpay says this payment was captured. Mark every order of the checkout paid.

    Returns what happened: processed, unknown_payment, amount_mismatch, or second_payment when the
    checkout was already paid with another payment. Repeating it is fine.
    """
    when = now or timezone.now()
    payments = list(
        Payment.objects.filter(provider=PROVIDER, provider_order_id=provider_order_id).order_by(
            "order_id"
        )
    )
    if not payments:
        logger.error("a payment arrived for an unknown provider order %s", provider_order_id)
        return "unknown_payment"
    if sum(p.amount_paise for p in payments) != amount_paise:
        logger.error(
            "captured %s for provider order %s but %s was asked: not accepted",
            amount_paise,
            provider_order_id,
            sum(p.amount_paise for p in payments),
        )
        return "amount_mismatch"

    paid_before = False
    with transaction.atomic():
        for payment in payments:  # ascending order id: the same order every change locks in
            order = Order.objects.select_for_update().get(pk=payment.order_id)
            locked = Payment.objects.select_for_update().get(pk=payment.pk)
            if _paid_on_another(order, locked):
                _send_back_second(order, locked, provider_payment_id, raw, when)
                continue
            if locked.status not in (PaymentStatus.PENDING.value, PaymentStatus.FAILED.value):
                # Already recorded or refunded: a replay changes nothing.
                paid_before |= locked.provider_payment_id != provider_payment_id
                continue
            locked.provider_payment_id = provider_payment_id
            locked.status = PaymentStatus.PAID.value
            locked.captured_at = when
            locked.raw = _kept(raw)
            locked.save()
            set_payment_status(order, PaymentStatus.PAID)
            order.version += 1
            order.save(update_fields=["payment_status", "version", "updated_at"])
            outbox_add(
                order,
                "payment.captured",
                when=when,
                extra={
                    "order_ids": [str(order.pk)],
                    "payment_id": str(locked.pk),
                    "amount_paise": locked.amount_paise,
                },
            )
            if order.status != OrderStatus.CANCELLED.value:
                notify_after_commit(order, Kind.PAYMENT_RECEIVED)
            if order.status == OrderStatus.CANCELLED.value:
                # The timer cancelled it before the money arrived: send the money back.
                logger.error(
                    "payment captured for the cancelled order %s: refunding in full", order.number
                )
                refund_create(
                    order,
                    locked.amount_paise,
                    "Payment arrived after the order was cancelled",
                    actor=Actor.SYSTEM,
                )
    if paid_before:
        # The customer paid twice. Core holds no payment to refund this one from, so a person sends
        # it back in Razorpay's dashboard.
        logger.error(
            "second payment %s for provider order %s, which was already paid: send it back",
            provider_payment_id,
            provider_order_id,
        )
        return "second_payment"
    return "processed"


def _paid_on_another(order: Order, payment: Payment) -> bool:
    """Is this new money for an order that another Razorpay order of the checkout already paid?"""
    unpaid = (PaymentStatus.PENDING.value, PaymentStatus.FAILED.value)
    return payment.status in unpaid and order.payment_status not in unpaid


def _send_back_second(
    order: Order, payment: Payment, provider_payment_id: str, raw: dict[str, Any], when: datetime
) -> None:
    """The customer paid twice: the second payment goes back in full, and the order keeps the
    first. The row says refunded from the start, because only one payment of an order may count
    as paid; its refund says whether the money has gone back. Vendor-admin is told of neither."""
    logger.error("order %s was paid twice: sending the second payment back", order.number)
    payment.provider_payment_id = provider_payment_id
    payment.status = PaymentStatus.REFUNDED.value
    payment.captured_at = when
    payment.raw = _kept(raw)
    payment.save()
    refund_second_payment(order, payment)


def payment_failed(provider_order_id: str, raw: dict[str, Any]) -> str:
    """Razorpay says the customer's attempt failed. The order stays placed (and may be tried
    again on the same Razorpay order); the unpaid timer cancels it if no payment succeeds in time.
    An order that another attempt already paid keeps its status."""
    with transaction.atomic():
        for payment in Payment.objects.filter(
            provider=PROVIDER, provider_order_id=provider_order_id
        ).order_by("order_id"):
            order = Order.objects.select_for_update().get(pk=payment.order_id)
            locked = Payment.objects.select_for_update().get(pk=payment.pk)
            if locked.status != PaymentStatus.PENDING.value:
                continue
            locked.status = PaymentStatus.FAILED.value
            locked.raw = _kept(raw)
            locked.save(update_fields=["status", "raw", "updated_at"])
            if order.payment_status == PaymentStatus.PENDING.value:
                set_payment_status(order, PaymentStatus.FAILED)
                order.save(update_fields=["payment_status", "updated_at"])
    return "processed"


def late_capture_found(order: Order) -> bool:
    """Before the timer cancels an unpaid online order, ask Razorpay whether the customer paid
    after all. True means a captured payment was found and recorded (do not cancel).

    If Razorpay cannot be asked, this raises RazorpayUnavailable: the caller must not cancel an
    order it is not sure is unpaid.
    """
    provider_order_ids = list(_started([order]))
    if not provider_order_ids:
        return False
    try:
        client = get_razorpay_client()
    except RazorpayNotConfigured as error:
        # A Razorpay order exists, so the customer may have paid: without the keys we cannot
        # tell, and an order we are not sure is unpaid must not be cancelled.
        raise RazorpayUnavailable(str(error)) from error
    for provider_order_id in provider_order_ids:
        for found in client.payments_of_order(provider_order_id):
            if found.status == "captured":
                outcome = payment_captured(
                    provider_order_id, found.id, found.amount_paise, {"id": found.id}
                )
                # "amount_mismatch": money was taken but not for what we asked. A person has to
                # look (it is logged as an error), and the order must not be cancelled meanwhile.
                return outcome in ("processed", "amount_mismatch")
    return False


# --- refunds to the customer --------------------------------------------------------------


def online_refund_send(refund_id: uuid.UUID, now: datetime | None = None) -> None:
    """Send a pending online refund to Razorpay, once.

    Safe to run twice and to run at the same moment as itself: the refund is claimed first, and
    before sending we ask Razorpay whether it already holds a refund carrying our refund id (a
    call that timed out after Razorpay accepted it, or a task run again after a crash). Raises
    RazorpayUnavailable so the Celery task retries. A refund Razorpay refuses is marked failed
    and logged as an error.
    """
    now = now or timezone.now()
    refund = Refund.objects.select_related("payment").filter(pk=refund_id).first()
    if refund is None or refund.payment.provider != PROVIDER:
        return
    if refund.status != RefundStatus.PENDING.value or refund.provider_refund_id:
        return  # already sent, finished or failed
    claimed = (
        Refund.objects.filter(
            pk=refund.pk, status=RefundStatus.PENDING.value, provider_refund_id=""
        )
        .filter(Q(send_claimed_at__isnull=True) | Q(send_claimed_at__lt=now - REFUND_CLAIM_LEASE))
        .update(send_claimed_at=now)
    )
    if not claimed:
        return  # another worker is sending it

    notes = {"refund_id": str(refund.pk), "order_id": str(refund.order_id)}
    payment_id = refund.payment.provider_payment_id
    try:
        client = get_razorpay_client()
        already = next(
            (
                r
                for r in client.refunds_of_payment(payment_id)
                if r.notes.get("refund_id") == notes["refund_id"]
            ),
            None,
        )
        result = already or client.refund(payment_id, refund.amount_paise, notes)
    except RazorpayRejected:
        logger.error("razorpay refused refund %s", refund.pk, exc_info=True)
        Refund.objects.filter(pk=refund.pk, status=RefundStatus.PENDING.value).update(
            status=RefundStatus.FAILED.value
        )
        return
    except BaseException:
        Refund.objects.filter(pk=refund.pk).update(send_claimed_at=None)  # let the retry go
        raise
    Refund.objects.filter(pk=refund.pk, provider_refund_id="").update(provider_refund_id=result.id)
    if result.status == "processed":
        refund_process(refund.pk, provider_refund_id=result.id, actor=Actor.SYSTEM)
    elif result.status == "failed":
        refund_fail(refund.pk, provider_refund_id=result.id)


def _find_refund(entity: dict[str, Any]) -> Refund | None:
    """Our refund for a Razorpay refund entity: by Razorpay's id, else by the id we put in its
    notes (the webhook can beat the answer to our refund call). A note that is not one of our ids
    (a refund made by hand in Razorpay's dashboard, say) finds nothing."""
    refund = Refund.objects.filter(provider_refund_id=str(entity.get("id", ""))).first()
    notes = entity.get("notes") or {}
    if refund is None and isinstance(notes, dict) and notes.get("refund_id"):
        try:
            ours = uuid.UUID(str(notes["refund_id"]))
        except ValueError:
            return None
        refund = Refund.objects.filter(pk=ours).first()
    return refund


def _refund_processed(entity: dict[str, Any]) -> str:
    refund = _find_refund(entity)
    if refund is None:
        logger.error("a processed refund arrived that we do not know: %s", entity.get("id"))
        return "unknown_refund"
    refund_process(refund.pk, provider_refund_id=str(entity["id"]), actor=Actor.SYSTEM)
    return "processed"


def _refund_failed(entity: dict[str, Any]) -> str:
    refund = _find_refund(entity)
    if refund is None:
        logger.error("a failed refund arrived that we do not know: %s", entity.get("id"))
        return "unknown_refund"
    refund_fail(refund.pk, provider_refund_id=str(entity["id"]))
    return "refund_failed"


# --- the webhook --------------------------------------------------------------------------


def _entity(payload: dict[str, Any], kind: str) -> dict[str, Any]:
    entity = payload["payload"][kind]["entity"]
    if not isinstance(entity, dict):
        raise KeyError(kind)
    return entity


def _dispatch(event_type: str, payload: dict[str, Any]) -> str:
    try:
        if event_type == "payment.captured":
            payment = _entity(payload, "payment")
            return payment_captured(
                str(payment["order_id"]), str(payment["id"]), int(payment["amount"]), payment
            )
        if event_type == "payment.failed":
            payment = _entity(payload, "payment")
            return payment_failed(str(payment["order_id"]), payment)
        if event_type == "refund.processed":
            return _refund_processed(_entity(payload, "refund"))
        if event_type == "refund.failed":
            return _refund_failed(_entity(payload, "refund"))
    except (KeyError, TypeError, ValueError):
        logger.error("malformed %s webhook", event_type, exc_info=True)
        return "malformed"
    return "ignored"


def webhook_handle(event_id: str, payload: dict[str, Any]) -> str:
    """Handle one verified Razorpay webhook, once. Returns the outcome ("duplicate" for a replay).

    The event is stored in the same transaction as its effects, so if handling fails nothing is
    kept and Razorpay's retry gets another go.
    """
    event_type = str(payload.get("event", ""))
    with transaction.atomic():
        try:
            with transaction.atomic():  # a savepoint: a duplicate must not spoil the outer one
                WebhookEvent.objects.create(
                    event_id=event_id,
                    provider=PROVIDER,
                    type=event_type,
                    payload=_without_payer(payload),
                )
        except IntegrityError:
            return "duplicate"
        outcome = _dispatch(event_type, payload)
        WebhookEvent.objects.filter(pk=event_id).update(outcome=outcome)
        return outcome


# --- sweeps: what must happen, even if a message was lost ---------------------------------


def refunds_overdue(now: datetime) -> QuerySet[Refund]:
    """Online refunds Razorpay has not finished within a day."""
    return Refund.objects.filter(
        payment__provider=PROVIDER,
        status=RefundStatus.PENDING.value,
        created_at__lt=now - timedelta(days=1),
    )


def refunds_failed() -> QuerySet[Refund]:
    """Online refunds that failed. Each needs a person until a later refund of at least its amount
    replaces it."""
    replaced = Refund.objects.filter(
        payment=OuterRef("payment"),
        created_at__gt=OuterRef("created_at"),
        status__in=[RefundStatus.PENDING.value, RefundStatus.PROCESSED.value],
        amount_paise__gte=OuterRef("amount_paise"),
    )
    return Refund.objects.filter(
        payment__provider=PROVIDER, status=RefundStatus.FAILED.value
    ).exclude(Exists(replaced))


def resend_pending_refunds(now: datetime | None = None) -> int:
    """Send online refunds that were asked for but never reached Razorpay: the broker was down
    when the commit happened, the task ran out of retries, or a worker died. Returns how many
    were looked at. A refund pending for over a day, or failed and not yet replaced by another,
    is logged as an error (someone must look)."""
    now = now or timezone.now()
    stale = list(
        Refund.objects.filter(
            status=RefundStatus.PENDING.value,
            provider_refund_id="",
            payment__provider=PROVIDER,
            created_at__lt=now - REFUND_CLAIM_LEASE,
        )
        .order_by("created_at")
        .values_list("pk", flat=True)[:BATCH]
    )
    deadline = time.monotonic() + 150
    for refund_id in stale:
        if time.monotonic() > deadline:
            break  # the rest next time
        try:
            online_refund_send(refund_id, now)
        except Exception:
            logger.warning("refund %s still cannot be sent", refund_id, exc_info=True)
    pending, failed = refunds_overdue(now).count(), refunds_failed().count()
    if pending or failed:
        logger.error(
            "online refunds need a person: %d pending for over a day, %d failed and not replaced",
            pending,
            failed,
        )
    return len(stale)


def report_unreconciled_payments(now: datetime | None = None) -> int:
    """Log an error for payment webhooks that Razorpay will not send again but that were not
    understood: money taken for an amount we did not ask, a payment for an order we do not know,
    a message we could not read. Returns how many in the last week."""
    now = now or timezone.now()
    events = list(
        WebhookEvent.objects.filter(
            outcome__in=UNRECONCILED_OUTCOMES, received_at__gte=now - timedelta(days=7)
        ).values_list("event_id", "outcome")
    )
    if events:
        logger.error(
            "%d payment webhooks need a person to look at them: %s",
            len(events),
            ", ".join(f"{event_id} ({outcome})" for event_id, outcome in events[:20]),
        )
    return len(events)
