"""Order writes. The cart is here (cart_add, cart_set_quantity, cart_remove,
cart_add_products); order_place, payment_capture and hold_release arrive in Phase 5.

Every cart change locks the person's cart row first, so two taps arriving together cannot
overwrite each other (the old backend read, changed and saved a JSON list with no lock).
"""

import uuid
from collections.abc import Sequence

from django.db import transaction

from shazlo.catalog.graphql import Variant, variants_of
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.selectors import is_buyable, vendor_ids_blocked
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.errors import vendor_not_approved
from shazlo.orders.models import MAX_QUANTITY, Cart, CartItem, OrderItem
from shazlo.orders.selectors import line_variant
from shazlo.users.models import User

MAX_LINES = 50


def _not_found() -> ApplicationError:
    return ApplicationError("Not found", {"code": "not_found"})


def _check_room(cart: Cart, new: int) -> None:
    """Refuse `new` more lines if that is too many. Only lines the cart shows count: nobody can
    see or remove a withdrawn one to make room."""
    lines = CartItem.objects.filter(cart=cart)
    if new == 0 or lines.count() + new <= MAX_LINES:
        return
    shown = sum(line_variant(line) is not None for line in lines.select_related("product"))
    if shown + new > MAX_LINES:
        raise ApplicationError("Your cart is full", {"code": "cart_full", "max": MAX_LINES})


def _check_quantity(quantity: int) -> None:
    if not 1 <= quantity <= MAX_QUANTITY:
        raise ApplicationError(
            "Invalid quantity",
            {
                "code": "validation_error",
                "fields": {"quantity": f"Use a number from 1 to {MAX_QUANTITY}"},
            },
        )


def locked_cart(user: User) -> Cart:
    cart, _ = Cart.objects.get_or_create(user=user)
    return Cart.objects.select_for_update().get(pk=cart.pk)


def _find_variant(variant_id: uuid.UUID) -> tuple[CatalogItem, Variant]:
    """The approved product holding this variant, which must be buyable here."""
    product = CatalogItem.objects.filter(
        status=CatalogItem.Status.APPROVED, variants__contains=[{"id": str(variant_id)}]
    ).first()
    if product is None:
        raise _not_found()
    variant = next((v for v in variants_of(product) if v.id == variant_id), None)
    if variant is None:
        raise _not_found()
    if not is_buyable(product):
        raise ApplicationError(
            "This product cannot be bought here",
            {"code": "not_buyable", "productId": str(product.pk)},
        )
    if product.vendor_id is not None and product.vendor_id in vendor_ids_blocked(
        [product.vendor_id]
    ):
        raise vendor_not_approved(productId=str(product.pk))
    return product, variant


@transaction.atomic
def cart_add(user: User, variant_id: uuid.UUID, quantity: int) -> None:
    """Add this many of a variant. Adding one already in the cart increases its quantity."""
    _check_quantity(quantity)
    product, _ = _find_variant(variant_id)
    cart = locked_cart(user)
    line = CartItem.objects.filter(cart=cart, variant_id=variant_id).first()
    if line is not None:
        if line.quantity + quantity > MAX_QUANTITY:
            raise ApplicationError(
                f"At most {MAX_QUANTITY} of one item",
                {"code": "quantity_limit", "max": MAX_QUANTITY},
            )
        line.quantity += quantity
        line.save(update_fields=["quantity"])
        return
    _check_room(cart, 1)
    CartItem.objects.create(cart=cart, variant_id=variant_id, product=product, quantity=quantity)


@transaction.atomic
def cart_set_quantity(user: User, line_id: uuid.UUID, quantity: int) -> None:
    """Set a line to exactly this quantity. Use cart_remove to take it out."""
    _check_quantity(quantity)
    cart = locked_cart(user)
    if not CartItem.objects.filter(cart=cart, pk=line_id).update(quantity=quantity):
        raise _not_found()


@transaction.atomic
def cart_remove(user: User, line_id: uuid.UUID) -> None:
    """Take a line out. Removing one that is already gone is fine, so a retry after a dropped
    connection succeeds (and another person's line id behaves like any unknown id)."""
    cart = locked_cart(user)
    CartItem.objects.filter(cart=cart, pk=line_id).delete()


@transaction.atomic
def cart_drop_withdrawn(user: User, variant_ids: Sequence[uuid.UUID]) -> int:
    """Take these lines out if they are still withdrawn, after a checkout has reported them
    (LinesWithdrawn). A line that is back stays, and so does a withdrawn one nobody was told
    about: the next checkout reports it. Returns how many went."""
    cart = locked_cart(user)
    rows = CartItem.objects.filter(cart=cart, variant_id__in=variant_ids).select_related("product")
    gone = [row.pk for row in rows if line_variant(row) is None]
    CartItem.objects.filter(pk__in=gone).delete()
    return len(gone)


@transaction.atomic
def cart_put_back(user: User, items: Sequence[OrderItem]) -> None:
    """Put the items of a checkout that came to nothing back in the bag it emptied. What the
    person added since stays, and nothing is refused: at most 20 of one item, but as many lines
    as there were, and a product no longer sold is reported by the next checkout as usual. Only a
    product that no longer exists is left out."""
    cart = locked_cart(user)
    known = set(
        CatalogItem.objects.filter(pk__in={item.product_id for item in items}).values_list(
            "pk", flat=True
        )
    )
    lines = {line.variant_id: line for line in CartItem.objects.filter(cart=cart)}
    for item in items:
        line = lines.get(item.variant_id)
        if line is not None:
            line.quantity = min(line.quantity + item.quantity, MAX_QUANTITY)
            line.save(update_fields=["quantity"])
        elif item.product_id in known:
            CartItem.objects.create(
                cart=cart,
                variant_id=item.variant_id,
                product_id=item.product_id,
                quantity=item.quantity,
            )


@transaction.atomic
def cart_add_products(user: User, products: Sequence[CatalogItem]) -> None:
    """Add one of each product, for 'add these closet items to my cart'.

    A product with one variant is added at quantity 1 (left alone if already in the cart). A
    product with several sizes needs the person to choose, and a scraped product cannot be
    bought here. All or nothing: if any product cannot be added, none are, and the error lists
    which ones and why, so the app can ask for sizes instead of silently skipping items.
    """
    needs_variant: list[str] = []
    not_buyable: list[str] = []
    vendor_blocked: list[str] = []
    blocked = vendor_ids_blocked(p.vendor_id for p in products if p.vendor_id is not None)
    chosen: list[tuple[CatalogItem, Variant]] = []
    for product in products:
        if not is_buyable(product):
            not_buyable.append(str(product.pk))
            continue
        if product.vendor_id in blocked:
            vendor_blocked.append(str(product.pk))
            continue
        variants = variants_of(product)
        if len(variants) != 1:
            needs_variant.append(str(product.pk))
            continue
        chosen.append((product, variants[0]))
    if needs_variant or not_buyable or vendor_blocked:
        raise ApplicationError(
            "Some products cannot be added to the cart",
            {
                "code": "cannot_add_to_cart",
                "needsVariant": needs_variant,
                "notBuyable": not_buyable,
                "vendorNotApproved": vendor_blocked,
            },
        )
    cart = locked_cart(user)
    existing = set(CartItem.objects.filter(cart=cart).values_list("variant_id", flat=True))
    new = [(p, v) for p, v in chosen if v.id not in existing]
    _check_room(cart, len(new))
    CartItem.objects.bulk_create(
        [CartItem(cart=cart, variant_id=v.id, product=p, quantity=1) for p, v in new]
    )
