"""When an account is deleted, its orders keep the money and lose the person.

Account deletion (users.user_anonymise) cannot reach the orders, since users sits below orders in
the layer rules, so this sweep does it (beat, every 5 minutes): it blanks the name, phone, address
and note on every order of a deleted account and writes `customer.deleted` in the same transaction,
so the vendor-admin service blanks its copy too. A customer without orders needs no event: the
vendor side knows customers only through their orders.

The same details, and what the customer typed as a reason, are also copied into the events waiting
for or already sent to the vendor-admin service, the order history and return requests, so those
are blanked with the orders. The bag goes too. (Swipes and taste: feed.tasks. Payment provider
messages never hold the payer's details: online.py stores only the fields support needs.)

It works from the orders, not from a record of what was done. Checkout refuses a deleted account
(checkout.lock_person), but an order that slipped in after the deletion all the same would be
erased by the next run, with a new event.
"""

import uuid

from django.db import transaction
from django.db.models import Q, QuerySet
from django.utils import timezone

from shazlo.orders.checkout import address_snapshot
from shazlo.orders.models import CartItem, Order, OrderStatusEvent, OutboxEvent, Return
from shazlo.orders.outbox import customer_deleted_add
from shazlo.orders.states import Actor
from shazlo.users.models import Address

BATCH = 100  # customers per run; a backlog is worked off over several runs
# What an event's payload copies from a person. The keys stay, so the event still fits its schema.
_PERSONAL_TEXT = ("customer_name", "customer_phone", "note", "reason")


def _blank_address() -> dict[str, str]:
    """Every key a stored address has, all empty, so the order still reads as an address."""
    return dict.fromkeys(address_snapshot(Address()), "")


def _still_personal(blank: dict[str, str]) -> QuerySet[Order]:
    """Orders of deleted accounts that still hold any personal detail."""
    typed_reason = Q(cancelled_by=Actor.CUSTOMER.value) & ~Q(cancel_reason="")
    return Order.objects.filter(customer__deleted_at__isnull=False).filter(
        ~Q(customer_name="", customer_phone="", address_snapshot=blank, note="") | typed_reason
    )


def deleted_customers_erase() -> int:
    """Erase the orders of up to a batch of deleted customers. Returns how many customers."""
    CartItem.objects.filter(cart__user__deleted_at__isnull=False).delete()
    blank = _blank_address()
    customers = list(
        _still_personal(blank)
        .order_by("customer_id")
        .values_list("customer_id", flat=True)
        .distinct()[:BATCH]
    )
    for customer_id in customers:
        _erase(customer_id, blank)
    return len(customers)


def _erase(customer_id: uuid.UUID, blank: dict[str, str]) -> None:
    now = timezone.now()
    with transaction.atomic():
        # Locked in id order, the order every change to several orders takes.
        orders = list(
            _still_personal(blank)
            .select_for_update()
            .filter(customer_id=customer_id)
            .order_by("pk")
        )
        if not orders:
            return  # erased by another run since it was found
        for order in orders:
            order.customer_name = ""
            order.customer_phone = ""
            order.address_snapshot = blank
            order.note = ""
            if order.cancelled_by == Actor.CUSTOMER.value:
                order.cancel_reason = ""  # a shop's reason stays
            order.updated_at = now
        Order.objects.bulk_update(
            orders,
            [
                "customer_name",
                "customer_phone",
                "address_snapshot",
                "note",
                "cancel_reason",
                "updated_at",
            ],
        )
        _erase_copies(customer_id, blank)
        customer_deleted_add(customer_id, when=now)


def _erase_copies(customer_id: uuid.UUID, blank: dict[str, str]) -> None:
    """Blank what was copied out of this customer's orders, however long ago."""
    orders = Order.objects.filter(customer_id=customer_id).values("pk")
    OrderStatusEvent.objects.filter(order__in=orders, actor_type=Actor.CUSTOMER.value).exclude(
        reason=""
    ).update(reason="")
    Return.objects.filter(order__in=orders).exclude(reason="").update(reason="")
    events = list(
        OutboxEvent.objects.select_for_update().filter(aggregate_id__in=orders).order_by("pk")
    )
    for event in events:
        for key in _PERSONAL_TEXT:
            if key in event.payload:
                event.payload[key] = ""
        if "address" in event.payload:
            event.payload["address"] = blank
    OutboxEvent.objects.bulk_update(events, ["payload"])
