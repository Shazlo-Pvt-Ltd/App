"""Stock writes: set the count, lock rows, reserve, release, commit, restock.

The arithmetic is in stock.py (pure). This module applies it to the Inventory rows, under locks:

- Every function that changes stock locks the rows first, in the order stock.lock_order gives
  (ascending variant id), so two orders that share variants queue behind each other instead of
  waiting on each other forever.
- The lock is what makes "two buyers, one unit left" safe. Without it both would read
  available = 1, both would write reserved = 1, and the unit would be sold twice. The CHECK
  constraint reserved <= on_hand on the table is a second line of defence for a bug here.
- Callers run inside a transaction (select_for_update refuses to work outside one). The
  functions that change stock on their own, like stock_release, open one themselves.
"""

import uuid
from collections.abc import Iterable, Mapping
from datetime import datetime

from django.db import IntegrityError, transaction
from django.db.models import F

from shazlo.catalog.models import CatalogItem
from shazlo.catalog.services import variant_stock_record
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import Inventory, Order, StockReservation
from shazlo.orders.states import ReservationStatus
from shazlo.orders.stock import (
    InsufficientStock,
    Stock,
    StockError,
    commit,
    lock_order,
    release,
    reserve,
    restock,
    set_on_hand,
    shortfalls,
)

MAX_ON_HAND = 100_000

# The locked rows of one operation, by variant id (as a string).
StockLocks = dict[str, Inventory]


def _stock_of(row: Inventory) -> Stock:
    return Stock(row.on_hand, row.reserved)


def _save(row: Inventory, stock: Stock) -> None:
    """Write the new numbers into a locked row and bump its version.

    Every change to stock goes through here (or `_stock_set`'s first count), so this is where the
    catalog's copy of "can it be bought" (catalog.VariantStock) is kept in step, in the same
    transaction. It is written only when the answer changes, not on every reservation.
    """
    was_in_stock = _stock_of(row).available > 0
    Inventory.objects.filter(pk=row.pk).update(
        on_hand=stock.on_hand, reserved=stock.reserved, version=F("version") + 1
    )
    row.on_hand, row.reserved, row.version = stock.on_hand, stock.reserved, row.version + 1
    if (stock.available > 0) != was_in_stock:
        variant_stock_record(row.product_id, row.variant_id, in_stock=stock.available > 0)


def stock_set(
    variant_id: uuid.UUID,
    on_hand: int,
    *,
    expected_version: int | None = None,
    vendor_id: uuid.UUID | None = None,
) -> Inventory:
    """The vendor counts the shelf: set how many units of a variant are on hand.

    `vendor_id`, when given, must be the owner of the variant: another vendor's variant looks
    exactly like one that does not exist.

    `expected_version` guards against a stale count: if the stock changed since the caller last
    looked (an order was placed, or another count came in), the call is refused and the caller
    must look again. The count can never go below what is already reserved.
    """
    if not 0 <= on_hand <= MAX_ON_HAND:
        raise ApplicationError(
            "Invalid stock count",
            {"code": "validation_error", "fields": {"onHand": f"Use 0 to {MAX_ON_HAND}"}},
        )
    for _ in range(2):  # the second round only happens if two first-time counts collide
        try:
            with transaction.atomic():
                return _stock_set(variant_id, on_hand, expected_version, vendor_id)
        except IntegrityError:
            continue
    raise ApplicationError("Try again", {"code": "conflict"})


def _not_found() -> ApplicationError:
    return ApplicationError("Not found", {"code": "not_found"})


def _stock_set(
    variant_id: uuid.UUID, on_hand: int, expected_version: int | None, vendor_id: uuid.UUID | None
) -> Inventory:
    # Who owns the variant is settled before the version is looked at. The other way round, a
    # variant nobody has counted answered "stale version" and another vendor's answered "not
    # found": a vendor could tell which variant ids exist. Both answer "not found" now.
    #
    # A vendor-scoped call only ever looks at (and so locks) that vendor's rows. Another vendor's
    # row is not found here, so it falls through to the catalog lookup below, which refuses it
    # with the same not_found as a variant that does not exist, and no lock is taken on it. A
    # bulk call has already locked its own vendor's rows in ascending order (stock_lock); a lock
    # on a foreign row, taken here out of that order, could wait on a checkout that waits on us.
    rows = Inventory.objects.select_for_update().filter(pk=variant_id)
    if vendor_id is not None:
        rows = rows.filter(vendor_id=vendor_id)
    row = rows.first()
    if row is None:
        product = CatalogItem.objects.filter(
            variants__contains=[{"id": str(variant_id)}],
            source=CatalogItem.Source.VENDOR,
            vendor_id__isnull=False,
        ).first()
        if product is None or product.vendor_id is None:
            raise _not_found()
        if vendor_id is not None and product.vendor_id != vendor_id:
            raise _not_found()
        # The owner's first count: there is no version yet, so the caller must say 0 (or nothing).
        if expected_version not in (None, 0):
            raise ApplicationError("Stale stock count", {"code": "stale_version", "version": 0})
        created = Inventory.objects.create(
            variant_id=variant_id, product=product, vendor_id=product.vendor_id, on_hand=on_hand
        )
        variant_stock_record(product.pk, variant_id, in_stock=on_hand > 0)
        return created
    if expected_version is not None and expected_version != row.version:
        raise ApplicationError(
            "Stale stock count", {"code": "stale_version", "version": row.version}
        )
    try:
        _save(row, set_on_hand(_stock_of(row), on_hand))
    except StockError as error:
        raise ApplicationError(
            "The count is below what is already reserved",
            {"code": "below_reserved", "reserved": row.reserved},
        ) from error
    return row


def variants_stocked_elsewhere(product_id: uuid.UUID, variant_ids: set[str]) -> set[str]:
    """The ids among these that already have a stock row under a product other than this one.

    A variant that has been counted belongs to its product for good: the stock row, the
    reservations and the old orders all point at it, whether or not the product still lists the
    variant. The catalog cannot see stock (orders sits above it), so the events route hands this
    to `event_receive` to refuse a product that claims such a variant. One query on the primary
    key; the ids come back in their canonical spelling.
    """
    if not variant_ids:
        return set()
    wanted = [uuid.UUID(variant_id) for variant_id in variant_ids]
    rows = Inventory.objects.filter(pk__in=wanted).exclude(product_id=product_id)
    return {str(pk) for pk in rows.values_list("pk", flat=True)}


def stock_lock(
    variant_ids: Iterable[uuid.UUID], *, vendor_id: uuid.UUID | None = None
) -> StockLocks:
    """Lock the stock rows of these variants, in ascending id order, and return them.

    A variant with no row is simply absent from the result (it counts as out of stock).
    `vendor_id`, when given, locks only that vendor's rows: a count from a vendor user must not
    hold another vendor's stock, even for the length of one transaction.
    """
    wanted = lock_order(str(v) for v in variant_ids)
    rows = Inventory.objects.select_for_update().filter(pk__in=wanted)
    if vendor_id is not None:
        rows = rows.filter(vendor_id=vendor_id)
    return {str(row.pk): row for row in rows.order_by("pk")}


def _unavailable(
    locks: Mapping[str, Inventory], wanted: Mapping[str, int]
) -> ApplicationError | None:
    short = shortfalls({k: _stock_of(row) for k, row in locks.items()}, wanted)
    if not short:
        return None
    return ApplicationError(
        "Not enough stock",
        {
            "code": "stock_unavailable",
            "lines": [
                {"variantId": s.variant_id, "wanted": s.wanted, "available": s.available}
                for s in short
            ],
        },
    )


def stock_check(locks: Mapping[str, Inventory], wanted: Mapping[uuid.UUID, int]) -> None:
    """Raise stock_unavailable, listing every short variant, unless all of it can be served."""
    error = _unavailable(locks, {str(v): q for v, q in wanted.items()})
    if error is not None:
        raise error


def stock_reserve(
    order: Order,
    wanted: Mapping[uuid.UUID, int],
    locks: StockLocks,
    expires_at: datetime | None = None,
) -> list[StockReservation]:
    """Hold these units for the order. All or nothing: if any variant is short, nothing is held.

    `locks` must come from stock_lock in this same transaction.
    """
    stock_check(locks, wanted)
    held: list[StockReservation] = []
    for variant_id in lock_order(str(v) for v in wanted):
        row = locks[variant_id]
        quantity = wanted[uuid.UUID(variant_id)]
        try:
            _save(row, reserve(_stock_of(row), quantity))
        except InsufficientStock as error:  # unreachable after stock_check; kept as a guard
            raise ApplicationError("Not enough stock", {"code": "stock_unavailable"}) from error
        held.append(
            StockReservation(
                order=order,
                variant_id=uuid.UUID(variant_id),
                quantity=quantity,
                expires_at=expires_at,
            )
        )
    # One INSERT for every line: this runs while the person, the cart and the stock are locked.
    return StockReservation.objects.bulk_create(held)


def _held(order: Order) -> list[StockReservation]:
    return list(
        StockReservation.objects.select_for_update()
        .filter(order=order, status=ReservationStatus.HELD.value)
        .order_by("variant_id")
    )


@transaction.atomic
def stock_release(order: Order) -> int:
    """Give the order's held units back (cancelled or expired). Safe to repeat: only units that
    are still held are released. Returns how many reservations were released."""
    held = _held(order)
    locks = stock_lock(r.variant_id for r in held)
    for reservation in held:
        row = locks.get(str(reservation.variant_id))
        if row is not None:
            _save(row, release(_stock_of(row), reservation.quantity))
        reservation.status = ReservationStatus.RELEASED.value
        reservation.save(update_fields=["status", "updated_at"])
    return len(held)


@transaction.atomic
def stock_commit(order: Order) -> int:
    """The goods have shipped: the held units leave the shelf for good. Safe to repeat."""
    held = _held(order)
    locks = stock_lock(r.variant_id for r in held)
    for reservation in held:
        row = locks.get(str(reservation.variant_id))
        if row is not None:
            _save(row, commit(_stock_of(row), reservation.quantity))
        reservation.status = ReservationStatus.COMMITTED.value
        reservation.save(update_fields=["status", "updated_at"])
    return len(held)


@transaction.atomic
def stock_restock(quantities: Mapping[uuid.UUID, int]) -> None:
    """Units come back (an accepted return) and go back on the shelf.

    Every row is locked at once, in ascending order, like every other stock change: locking
    them one by one in the order the customer listed the returned items could deadlock with a
    checkout locking the same variants in ascending order.
    """
    locks = stock_lock(quantities)
    for variant_id in lock_order(str(v) for v in quantities):
        row = locks.get(variant_id)
        if row is None:
            continue  # the vendor stopped tracking this variant; nothing to add to
        _save(row, restock(_stock_of(row), quantities[uuid.UUID(variant_id)]))
