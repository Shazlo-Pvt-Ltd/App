"""closetAddToCart: the one operation that needs both closets and the cart.

It lives in the api layer because closets and orders are siblings that may not import each
other (see the import-linter contract in pyproject.toml); api sits above both and joins them.
"""

import uuid

import strawberry
from asgiref.sync import sync_to_async
from strawberry.types import Info

from shazlo.auth.graphql import current_user
from shazlo.auth.permissions import IsCustomer
from shazlo.auth.rate_limits import enforce_per_uid
from shazlo.closets.selectors import closet_products
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.graphql import CART_WRITE_PER_USER, Cart
from shazlo.orders.selectors import cart_get
from shazlo.orders.services import MAX_LINES, cart_add_products
from shazlo.users.models import User


def _add_to_cart(user: User, closet_id: uuid.UUID, product_ids: list[uuid.UUID]) -> Cart:
    if not product_ids or len(product_ids) > MAX_LINES:
        raise ApplicationError(
            f"Choose between 1 and {MAX_LINES} products",
            {"code": "validation_error", "fields": {"productIds": "Wrong number of products"}},
        )
    products = closet_products(user, closet_id, product_ids)
    cart_add_products(user, products)
    return Cart.from_view(cart_get(user))


@strawberry.type
class ClosetCartMutation:
    @strawberry.mutation(permission_classes=[IsCustomer])
    async def closet_add_to_cart(
        self, info: Info, closet_id: uuid.UUID, product_ids: list[uuid.UUID]
    ) -> Cart:
        """Add products from one of your closets to your cart, one of each.

        All or nothing. Products with several sizes, and scraped products that cannot be
        bought here, are reported in the error so the app can ask for a size or link out.
        """
        user = await current_user(info)
        await enforce_per_uid(CART_WRITE_PER_USER, str(user.pk))
        return await sync_to_async(_add_to_cart)(user, closet_id, product_ids)
