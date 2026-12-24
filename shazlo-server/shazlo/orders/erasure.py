"""When an account is deleted, its orders keep the money and lose the person.

Account deletion (users.user_anonymise) cannot reach the orders, since users sits below orders in
the layer rules, so this sweep does it (beat, every 5 minutes): it blanks the name, phone, address
and note on every order of a deleted account and writes `customer.deleted` in the same transaction,
so the vendor-admin service blanks its copy too. A customer without orders needs no event: the
vendor side knows customers only through their orders.

It works from the orders, not from a record of what was done. Checkout refuses a deleted account
(checkout.lock_person), but an order that slipped in after the deletion all the same would be
erased by the next run, with a new event.
"""

import uuid

from django.db import transaction
from django.db.models import QuerySet
from django.utils import timezone

from shazlo.orders.checkout import address_snapshot
from shazlo.orders.models import Order
from shazlo.orders.outbox import customer_deleted_add
from shazlo.users.models import Address

BATCH = 100  # customers per run; a backlog is worked off over several runs


def _blank_address() -> dict[str, str]:
    """Every key a stored address has, all empty, so the order still reads as an address."""
    return dict.fromkeys(address_snapshot(Address()), "")


def _still_personal(blank: dict[str, str]) -> QuerySet[Order]:
    """Orders of deleted accounts that still hold any personal detail."""
    return Order.objects.filter(customer__deleted_at__isnull=False).exclude(
        customer_name="", customer_phone="", address_snapshot=blank, note=""
    )


def deleted_customers_erase() -> int:
    """Erase the orders of up to a batch of deleted customers. Returns how many customers."""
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
            order.updated_at = now
        Order.objects.bulk_update(
            orders, ["customer_name", "customer_phone", "address_snapshot", "note", "updated_at"]
        )
        customer_deleted_add(customer_id, when=now)
