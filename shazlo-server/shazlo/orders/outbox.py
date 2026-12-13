"""Writing OutboxEvent rows: the facts the vendor-admin service will be told.

Always call these inside the transaction that changes the order, so the change and the fact
about it are saved together or not at all. shazlo/orders/publisher.py sends them. Each payload
must match its schema in contracts/events/ (test_outbox_events.py checks every one Core writes).
"""

import uuid
from datetime import datetime
from typing import Any

from shazlo.orders.models import Order, OutboxEvent

CUSTOMER_DELETED_VERSION = 1  # a customer has no version; the event is the same every time


def order_snapshot(order: Order, *, full: bool = False) -> dict[str, Any]:
    """What a receiver needs to know about an order. `full` adds the delivery details and the
    items, for the first event (order.placed); later events are compact."""
    snapshot: dict[str, Any] = {
        "order_id": str(order.pk),
        "number": order.number,
        "vendor_id": str(order.vendor_id),
        "vendor_name": order.vendor_name,
        "customer_id": str(order.customer_id),
        "checkout_group_id": str(order.checkout_group_id),
        "status": order.status,
        "payment_method": order.payment_method,
        "payment_status": order.payment_status,
        "subtotal_paise": order.subtotal_paise,
        "delivery_fee_paise": order.delivery_fee_paise,
        "discount_paise": order.discount_paise,
        "total_paise": order.total_paise,
        "commission_bps": order.commission_bps,
        "commission_paise": order.commission_paise,
        "vendor_net_paise": order.vendor_net_paise,
        "placed_at": order.placed_at.isoformat(),
        "version": order.version,
    }
    if full:
        snapshot["customer_name"] = order.customer_name
        snapshot["customer_phone"] = order.customer_phone
        snapshot["address"] = order.address_snapshot
        snapshot["note"] = order.note
        snapshot["items"] = [
            {
                "variant_id": str(item.variant_id),
                "product_id": str(item.product_id),
                "title": item.title,
                "size": item.size,
                "color": item.color,
                "image_url": item.image_url,
                "unit_price_paise": item.unit_price_paise,
                "quantity": item.quantity,
            }
            for item in order.items.all()
        ]
    return snapshot


def outbox_add(
    order: Order,
    event_type: str,
    *,
    when: datetime,
    full: bool = False,
    extra: dict[str, Any] | None = None,
) -> OutboxEvent:
    """`when` is when the change happened (the envelope's and the payload's `occurred_at`).
    `extra` adds fields that belong to this event only (a payment's amount, a refund's id)."""
    return OutboxEvent.objects.create(
        type=event_type,
        aggregate_id=order.pk,
        version=order.version,
        payload={
            **order_snapshot(order, full=full),
            "occurred_at": when.isoformat(),
            **(extra or {}),
        },
    )


def customer_deleted_add(customer_id: uuid.UUID, *, when: datetime) -> OutboxEvent:
    return OutboxEvent.objects.create(
        type="customer.deleted",
        aggregate_id=customer_id,
        version=CUSTOMER_DELETED_VERSION,
        payload={"customer_id": str(customer_id), "occurred_at": when.isoformat()},
    )
