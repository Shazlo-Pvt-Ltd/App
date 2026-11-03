"""Cart, Order, OrderItem, Payment.

Only the cart exists so far (docs/04-database-design.md tables 18 and 19). Orders arrive in
Phase 5.
"""

import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q

from shazlo.catalog.models import CatalogItem
from shazlo.core.models import BaseModel

MAX_QUANTITY = 20  # per line


class Cart(BaseModel):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="cart"
    )

    def __str__(self) -> str:
        return f"cart of {self.user_id}"


class CartItem(models.Model):
    """One variant (a size and colour of a product) and how many of it.

    Prices are never stored here: the cart always shows the catalog's current price, and an
    order will snapshot it at checkout. variant_id is a plain id because variants live inside
    the product's JSON list, not in a table of their own.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    cart = models.ForeignKey(Cart, on_delete=models.CASCADE, related_name="lines")
    variant_id = models.UUIDField()
    product = models.ForeignKey(CatalogItem, on_delete=models.CASCADE, related_name="+")
    quantity = models.PositiveSmallIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["cart", "variant_id"], name="cart_item_unique_variant"),
            models.CheckConstraint(
                condition=Q(quantity__gte=1) & Q(quantity__lte=MAX_QUANTITY),
                name="cart_item_quantity_between_1_and_20",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.quantity} x {self.variant_id}"
