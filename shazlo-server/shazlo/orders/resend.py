"""Telling the vendor-admin service about orders again, when it has lost track of them.

Its nightly check compares versions with ours (selectors.versions_page) and asks for the orders
that differ. We answer with a fresh full snapshot of each, as an `order.placed` event, which the
receiver treats as "here is the whole order as it is now".
"""

import uuid
from collections.abc import Iterable

from django.db import transaction
from django.utils import timezone

from shazlo.orders.models import Order
from shazlo.orders.outbox import outbox_add


def orders_resend(order_ids: Iterable[uuid.UUID]) -> int:
    """Queue a fresh full snapshot of each of these orders. Returns how many were found.

    The version goes up by one first. A snapshot at the version the receiver already holds would
    be ignored as stale, which is exactly what the request is trying to fix. Ids that match no
    order are skipped. The orders are locked in id order whatever order they were asked for in,
    so two overlapping requests can never wait on each other.
    """
    ids = sorted(set(order_ids))
    if not ids:
        return 0
    now = timezone.now()
    with transaction.atomic():
        orders = (
            Order.objects.select_for_update()
            .filter(pk__in=ids)
            .order_by("pk")
            .prefetch_related("items")
        )
        count = 0
        for order in orders:
            order.version += 1
            order.save(update_fields=["version", "updated_at"])
            outbox_add(order, "order.placed", when=now, full=True)
            count += 1
        return count
