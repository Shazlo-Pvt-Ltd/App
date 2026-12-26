"""Order reads: cart_get, order_get and order_list.

The cart is shown with the catalog's current prices, so the total is always computed here on
the server. A line whose product was hidden, or whose variant was removed, is left out of the
list and the total rather than shown with a stale price.
"""

import base64
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from django.db import models

from shazlo.catalog.graphql import Variant, variants_of
from shazlo.catalog.models import CatalogItem
from shazlo.core.cursors import cursor_time
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import CartItem, CheckoutAttempt, Inventory, Order, OrderItem
from shazlo.users.models import User


@dataclass(frozen=True)
class CartLineView:
    id: uuid.UUID
    product: CatalogItem
    variant: Variant
    quantity: int


@dataclass(frozen=True)
class CartView:
    lines: list[CartLineView]
    subtotal_paise: int


def line_variant(line: CartItem) -> Variant | None:
    """What this cart line buys, or None if it was withdrawn: the product is not approved any
    more, or the variant is gone from it. The cart, checkout and cart_drop_withdrawn all ask
    here, so checkout can never refuse a line for a reason the cart would not hide it for."""
    if line.product.status != CatalogItem.Status.APPROVED:
        return None
    return next((v for v in variants_of(line.product) if v.id == line.variant_id), None)


def cart_get(user: User) -> CartView:
    """The user's cart, oldest line first. Reading never creates a cart."""
    rows = (
        CartItem.objects.filter(cart__user=user)
        .select_related("product")
        .order_by("created_at", "id")
    )
    lines: list[CartLineView] = []
    for row in rows:
        variant = line_variant(row)
        if variant is None:
            continue
        lines.append(
            CartLineView(id=row.pk, product=row.product, variant=variant, quantity=row.quantity)
        )
    return CartView(
        lines=lines, subtotal_paise=sum(line.variant.price_paise * line.quantity for line in lines)
    )


DEFAULT_PAGE = 20
MAX_PAGE = 50


def _orders() -> "models.QuerySet[Order]":
    return Order.objects.prefetch_related("items", "events")  # events: oldest first (Meta)


def order_get(user: User, order_id: uuid.UUID) -> Order | None:
    """One of the person's orders, or None. Another person's order looks like a missing one."""
    return _orders().filter(pk=order_id, customer=user).first()


def order_list_by_ids(user: User, ids: list[uuid.UUID]) -> list[Order]:
    """These orders of the person, with their items and history loaded."""
    return list(_orders().filter(customer=user, pk__in=ids))


def order_list_by_group(user: User, checkout_group_id: uuid.UUID) -> list[Order]:
    """The orders one checkout made, with their items and history loaded."""
    return list(
        _orders().filter(customer=user, checkout_group_id=checkout_group_id).order_by("number")
    )


def reviewable_product(user: User, order_item_id: uuid.UUID) -> uuid.UUID:
    """The product of one of the person's order items, if they may review it: its order has been
    delivered, even if it was returned or refunded afterwards (docs/b23-reviews-plan.md).
    Someone else's item looks exactly like a missing one."""
    item = (
        OrderItem.objects.filter(pk=order_item_id, order__customer=user)
        .select_related("order")
        .first()
    )
    if item is None:
        raise ApplicationError("Not found", {"code": "not_found"})
    if item.order.delivered_at is None:
        raise ApplicationError(
            "You can review an item once it has been delivered", {"code": "review_not_allowed"}
        )
    return item.product_id


def order_cursor(order: Order) -> str:
    """An opaque marker meaning "after this order" in the person's list, newest first."""
    return base64.urlsafe_b64encode(f"{order.placed_at.isoformat()}|{order.pk}".encode()).decode()


def _parse_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        stamp, order_id = base64.urlsafe_b64decode(cursor.encode()).decode().split("|")
        return cursor_time(stamp), uuid.UUID(order_id)
    except (ValueError, UnicodeDecodeError):
        raise ApplicationError(
            "Invalid cursor",
            {"code": "validation_error", "fields": {"cursor": "Not a valid cursor"}},
        ) from None


def order_list(user: User, *, cursor: str | None = None, limit: int | None = None) -> list[Order]:
    """The person's orders, newest first, one page at a time. Pass the last order's cursor to get
    the next page."""
    size = DEFAULT_PAGE if limit is None else limit
    if not 1 <= size <= MAX_PAGE:
        raise ApplicationError(
            "Invalid page size",
            {"code": "validation_error", "fields": {"limit": f"Use 1 to {MAX_PAGE}"}},
        )
    orders = _orders().filter(customer=user)
    if cursor:
        placed_at, order_id = _parse_cursor(cursor)
        orders = orders.filter(
            models.Q(placed_at__lt=placed_at) | models.Q(placed_at=placed_at, pk__lt=order_id)
        )
    return list(orders.order_by("-placed_at", "-pk")[:size])


# --- versions, for reconciliation with the vendor-admin service ---------------------------------

VersionKind = Literal["order", "inventory"]
KIND_ORDER: VersionKind = "order"
KIND_INVENTORY: VersionKind = "inventory"
VERSION_KINDS: tuple[VersionKind, ...] = (KIND_ORDER, KIND_INVENTORY)  # the order pages come in


@dataclass(frozen=True)
class VersionRow:
    kind: VersionKind
    id: uuid.UUID
    version: int


@dataclass(frozen=True)
class VersionCursor:
    """Where the next page starts: just after this row."""

    kind: VersionKind
    id: uuid.UUID


@dataclass(frozen=True)
class VersionsPage:
    items: list[VersionRow]
    next_cursor: VersionCursor | None  # None on the last page


def _version_rows(
    kind: VersionKind, after: VersionCursor | None, limit: int
) -> list[tuple[uuid.UUID, int]]:
    """Up to `limit` (id, version) pairs of this kind in id order, after the cursor if given."""
    if kind == KIND_ORDER:
        orders = Order.objects.order_by("pk")
        if after is not None:
            orders = orders.filter(pk__gt=after.id)
        return list(orders.values_list("pk", "version")[:limit])
    stock = Inventory.objects.order_by("pk")
    if after is not None:
        stock = stock.filter(pk__gt=after.id)
    return list(stock.values_list("pk", "version")[:limit])


def versions_page(kinds: Sequence[str], *, after: VersionCursor | None, limit: int) -> VersionsPage:
    """The current version of every order and stock row, a page at a time.

    Rows come in a fixed order (orders, then stock; by id within each), so a cursor naming the
    last row of a page is enough to continue. One row more than `limit` is read to know whether
    another page follows, so the last page never has a cursor that leads to an empty one.
    """
    items: list[VersionRow] = []
    for kind in (k for k in VERSION_KINDS if k in kinds):
        if after is not None and VERSION_KINDS.index(kind) < VERSION_KINDS.index(after.kind):
            continue  # an earlier kind than the cursor: already sent
        wanted = limit + 1 - len(items)
        start = after if after is not None and kind == after.kind else None
        items += [
            VersionRow(kind, pk, version) for pk, version in _version_rows(kind, start, wanted)
        ]
        if len(items) > limit:
            break
    if len(items) > limit:
        items = items[:limit]
        return VersionsPage(items, VersionCursor(items[-1].kind, items[-1].id))
    return VersionsPage(items, None)


def checkout_attempt_get(user: User, attempt_id: uuid.UUID) -> CheckoutAttempt | None:
    """The person's own attempt; None for one that does not exist or is someone else's."""
    return CheckoutAttempt.objects.filter(pk=attempt_id, customer=user).first()


def checkout_attempt_by_key(user: User, idempotency_key: str) -> CheckoutAttempt | None:
    """The attempt the person's start with this key made, if it got that far."""
    return CheckoutAttempt.objects.filter(
        customer=user, idempotency_key=idempotency_key.strip()
    ).first()
