"""Order reads: cart_get, order_get and order_list.

The cart is shown with the catalog's current prices, so the total is always computed here on
the server. A line whose product was hidden, or whose variant was removed, is left out of the
list and the total rather than shown with a stale price.
"""

import base64
import uuid
from dataclasses import dataclass
from datetime import datetime

from django.db import models
from django.db.models import Prefetch

from shazlo.catalog.graphql import Variant, variants_of
from shazlo.catalog.models import CatalogItem
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.models import CartItem, Order, OrderStatusEvent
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


def is_buyable(product: CatalogItem) -> bool:
    """Only vendor items can be bought here; scraped items link out to the original shop."""
    return product.source == CatalogItem.Source.VENDOR and product.vendor_id is not None


def cart_get(user: User) -> CartView:
    """The user's cart, oldest line first. Reading never creates a cart."""
    rows = (
        CartItem.objects.filter(cart__user=user, product__status=CatalogItem.Status.APPROVED)
        .select_related("product")
        .order_by("created_at", "id")
    )
    lines: list[CartLineView] = []
    for row in rows:
        variant = next((v for v in variants_of(row.product) if v.id == row.variant_id), None)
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
    # The history in the order it happened (ids only go up); without ORDER BY Postgres may
    # return the rows in any order.
    events = Prefetch("events", queryset=OrderStatusEvent.objects.order_by("id"))
    return Order.objects.prefetch_related("items", events)


def order_get(user: User, order_id: uuid.UUID) -> Order | None:
    """One of the person's orders, or None. Another person's order looks like a missing one."""
    return _orders().filter(pk=order_id, customer=user).first()


def order_list_by_ids(user: User, ids: list[uuid.UUID]) -> list[Order]:
    """These orders of the person, with their items and history loaded."""
    return list(_orders().filter(customer=user, pk__in=ids))


def order_cursor(order: Order) -> str:
    """An opaque marker meaning "after this order" in the person's list, newest first."""
    return base64.urlsafe_b64encode(f"{order.placed_at.isoformat()}|{order.pk}".encode()).decode()


def _parse_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        stamp, order_id = base64.urlsafe_b64decode(cursor.encode()).decode().split("|")
        return datetime.fromisoformat(stamp), uuid.UUID(order_id)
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
