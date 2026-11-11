"""Push notifications to the customer about their orders.

    a change happens (placed, confirmed, shipped...)   in the transaction, notify_after_commit
    the transaction commits                            only then is a task queued
    notify_order                                       one task per phone (see below)
    send_push                                          one message to one phone, with retries

Why it works this way:
- After the commit, never before: a change that rolls back must not announce itself.
- One task per phone, so that a retry for one phone that was briefly unreachable does not send
  the same message again to the phones that already got it.
- A phone FCM says is gone (the app was removed) is forgotten: its Device row is deleted.
- A lost or late push never affects the order (architecture.md: "Push lost or delayed; the order
  is unaffected"). Nothing here can fail a change.
- Messages hold the order number and the shop's name, never a phone number, an address, a
  person's name or what was bought: a notification shows on a locked screen.
"""

import enum
import logging
import uuid

from django.core.cache import cache
from django.db import transaction

from shazlo.integrations.fcm import (
    FcmRejected,
    PushMessage,
    SendResult,
    get_fcm_client,
)
from shazlo.orders.models import Order
from shazlo.users.models import Device

logger = logging.getLogger(__name__)

# How long a sent push is remembered, so a redelivered task does not send it again. Longer than
# any retry or redelivery can take (Celery's visibility timeout).
PUSH_DEDUPE_SECONDS = 24 * 3600


class Kind(enum.Enum):
    PLACED = "placed"
    CONFIRMED = "confirmed"
    SHIPPED = "shipped"
    DELIVERED = "delivered"
    CANCELLED = "cancelled"
    RETURN_REQUESTED = "return_requested"
    RETURN_APPROVED = "return_approved"
    RETURN_DECLINED = "return_declined"
    PAYMENT_RECEIVED = "payment_received"
    REFUND_SENT = "refund_sent"


def message_for(kind: Kind, order: Order) -> PushMessage:
    """The words for this event. Pure: it reads only the order's number and the shop's name."""
    number, shop = order.number, order.vendor_name or "The shop"
    title, body = {
        Kind.PLACED: ("Order placed", f"We have your order {number}. {shop} will confirm it soon."),
        Kind.CONFIRMED: ("Order confirmed", f"{shop} confirmed order {number}."),
        Kind.SHIPPED: ("On its way", f"Order {number} has been shipped."),
        Kind.DELIVERED: ("Delivered", f"Order {number} was delivered."),
        Kind.CANCELLED: ("Order cancelled", f"Order {number} was cancelled."),
        Kind.RETURN_REQUESTED: ("Return requested", f"We have your return request for {number}."),
        Kind.RETURN_APPROVED: ("Return approved", f"{shop} approved the return of order {number}."),
        Kind.RETURN_DECLINED: (
            "Return declined",
            f"{shop} could not accept the return of {number}.",
        ),
        Kind.PAYMENT_RECEIVED: (
            "Payment received",
            f"We received your payment for order {number}.",
        ),
        Kind.REFUND_SENT: ("Refund sent", f"Your refund for order {number} has been sent."),
    }[kind]
    return PushMessage(
        title=title,
        body=body,
        data={
            "type": "order",
            "kind": kind.value,
            "order_id": str(order.pk),
            "status": order.status,
        },
    )


def notify_after_commit(order: Order, kind: Kind) -> None:
    """Queue the notification once the surrounding transaction has committed. If it rolls back,
    nothing is sent."""
    order_id = order.pk
    # robust: a failure to queue one message is logged and does not stop the rest
    transaction.on_commit(lambda: _queue(order_id, kind), robust=True)


def _queue(order_id: uuid.UUID, kind: Kind) -> None:
    from shazlo.orders.tasks import notify_order  # tasks import this module

    notify_order.delay(str(order_id), kind.value)


def devices_to_notify(order: Order) -> list[Device]:
    """The customer's phones, unless their account has been deleted."""
    if order.customer.deleted_at is not None or not order.customer.is_active:
        return []
    return list(Device.objects.filter(user_id=order.customer_id).order_by("created_at"))


def fan_out(order_id: uuid.UUID, kind: Kind) -> int:
    """Queue one send_push task per phone. Returns how many."""
    from shazlo.orders.tasks import send_push

    order = Order.objects.select_related("customer").filter(pk=order_id).first()
    if order is None:
        return 0
    devices = devices_to_notify(order)
    for device in devices:
        send_push.delay(str(order.pk), kind.value, str(device.pk))
    return len(devices)


def send_to_device(order_id: uuid.UUID, kind: Kind, device_id: uuid.UUID) -> SendResult | None:
    """Send one message to one phone. Raises FcmUnavailable so the task retries. Returns None
    when there was nothing to do (the order or phone is gone)."""
    order = Order.objects.filter(pk=order_id).first()
    # Still this customer's phone: device_register moves a phone's row to whoever signs in on it
    # next, so a send queued (or retrying) from before must not reach the new person.
    device = (
        Device.objects.filter(pk=device_id, user_id=order.customer_id).first() if order else None
    )
    if order is None or device is None:
        return None
    # A redelivered task (acks_late) or a repeated fan-out must not push the same news twice.
    sent_key = f"push-sent:{order.pk}:{kind.value}:{device.pk}"
    if cache.get(sent_key):
        return None
    try:
        result = get_fcm_client().send(device.push_token, message_for(kind, order))
    except FcmRejected:
        logger.error(
            "FCM refused a %s message for order %s", kind.value, order.number, exc_info=True
        )
        return None
    if result is SendResult.INVALID_TOKEN:
        Device.objects.filter(pk=device.pk).delete()  # the phone is gone
    else:
        cache.set(sent_key, 1, timeout=PUSH_DEDUPE_SECONDS)
    return result
