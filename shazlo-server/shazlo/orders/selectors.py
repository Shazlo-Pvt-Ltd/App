"""Order reads: cart_get (order_list_for_user arrives in Phase 5).

The cart is shown with the catalog's current prices, so the total is always computed here on
the server. A line whose product was hidden, or whose variant was removed, is left out of the
list and the total rather than shown with a stale price.
"""

import uuid
from dataclasses import dataclass

from shazlo.catalog.graphql import Variant, variants_of
from shazlo.catalog.models import CatalogItem
from shazlo.orders.models import CartItem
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
