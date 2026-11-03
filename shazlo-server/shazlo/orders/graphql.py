"""Cart types and operations (docs/05-api-design.md section 3). Order and checkout operations
arrive in Phase 5. All need a signed-up customer: guests are asked to sign up first.
"""

import uuid

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsCustomer
from shazlo.auth.rate_limits import enforce_per_uid
from shazlo.catalog.graphql import Product, Variant
from shazlo.core.rate_limit import Rule
from shazlo.orders.selectors import CartView, cart_get
from shazlo.orders.services import cart_add, cart_remove, cart_set_quantity
from shazlo.users.models import User

CART_WRITE_PER_USER = Rule("cart_write_user", limit=120, window_seconds=60)


@strawberry.type
class CartLine:
    id: uuid.UUID
    variant: Variant
    product: Product
    quantity: int


@strawberry.type
class Cart:
    lines: list[CartLine]
    subtotal_paise: int  # worked out here from current catalog prices, never sent by the app

    @staticmethod
    def from_view(view: CartView) -> "Cart":
        return Cart(
            lines=[
                CartLine(
                    id=line.id,
                    variant=line.variant,
                    product=Product.from_item(line.product),
                    quantity=line.quantity,
                )
                for line in view.lines
            ],
            subtotal_paise=view.subtotal_paise,
        )


def _present(user: User) -> Cart:
    return Cart.from_view(cart_get(user))


def _add(user: User, variant_id: uuid.UUID, quantity: int) -> Cart:
    cart_add(user, variant_id, quantity)
    return _present(user)


def _set_quantity(user: User, line_id: uuid.UUID, quantity: int) -> Cart:
    cart_set_quantity(user, line_id, quantity)
    return _present(user)


def _remove(user: User, line_id: uuid.UUID) -> Cart:
    cart_remove(user, line_id)
    return _present(user)


@strawberry.type
class CartQuery:
    @strawberry.field(permission_classes=[IsCustomer])
    async def cart(self, info: Info) -> Cart:
        user = await current_user(info)
        return await sync_to_async(_present)(user)


@strawberry.type
class CartMutation:
    @strawberry.mutation(permission_classes=[IsCustomer])
    async def cart_add(self, info: Info, variant_id: uuid.UUID, quantity: int) -> Cart:
        user = await current_user(info)
        await enforce_per_uid(CART_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_add)(user, variant_id, quantity)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def cart_set_quantity(self, info: Info, line_id: uuid.UUID, quantity: int) -> Cart:
        user = await current_user(info)
        await enforce_per_uid(CART_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_set_quantity)(user, line_id, quantity)

    @strawberry.mutation(permission_classes=[IsCustomer])
    async def cart_remove(self, info: Info, line_id: uuid.UUID) -> Cart:
        user = await current_user(info)
        await enforce_per_uid(CART_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_remove)(user, line_id)
