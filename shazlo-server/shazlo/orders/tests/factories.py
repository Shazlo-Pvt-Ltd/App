"""Test data for orders. The defaults add up (the database checks that they do)."""

import uuid

import factory
from django.utils import timezone
from factory.django import DjangoModelFactory

from shazlo.catalog.services import variant_stock_record
from shazlo.orders.models import (
    Inventory,
    Order,
    OrderItem,
    OrderStatusEvent,
    OutboxEvent,
    Payment,
    Refund,
    StockReservation,
)
from shazlo.users.tests.factories import UserFactory


class InventoryFactory(DjangoModelFactory[Inventory]):
    class Meta:
        model = Inventory
        skip_postgeneration_save = True  # catalog_copy writes another table, not this row

    variant_id = factory.LazyFunction(uuid.uuid4)
    product = factory.SubFactory("shazlo.catalog.tests.factories.VendorCatalogItemFactory")
    vendor_id = factory.SelfAttribute("product.vendor_id")
    on_hand = 10
    reserved = 0

    @factory.post_generation
    def catalog_copy(self: Inventory, create: bool, extracted: object, **kwargs: object) -> None:
        """The real stock writes keep catalog.VariantStock in step; a row made here does too."""
        if create:
            variant_stock_record(
                self.product_id, self.variant_id, in_stock=self.on_hand - self.reserved > 0
            )


class OrderFactory(DjangoModelFactory[Order]):
    """Rs 1598.00 of goods, 15% commission, no delivery fee: the numbers of the golden test."""

    class Meta:
        model = Order

    number = factory.Sequence(lambda n: f"SHZ-2026-{n + 1:06d}")
    customer = factory.SubFactory(UserFactory)
    vendor_id = factory.LazyFunction(uuid.uuid4)
    vendor_name = "Asha Textiles"
    checkout_group_id = factory.LazyFunction(uuid.uuid4)
    idempotency_key = factory.LazyFunction(lambda: uuid.uuid4().hex)
    payment_method = "cod"
    subtotal_paise = 159800
    delivery_fee_paise = 0
    discount_paise = 0
    total_paise = 159800
    commission_bps = 1500
    commission_paise = 23970
    vendor_net_paise = 135830
    customer_name = "Asha Shah"
    customer_phone = "+919876543210"


class OrderItemFactory(DjangoModelFactory[OrderItem]):
    class Meta:
        model = OrderItem

    order = factory.SubFactory(OrderFactory)
    variant_id = factory.LazyFunction(uuid.uuid4)
    product_id = factory.LazyFunction(uuid.uuid4)
    title = "Cotton kurta"
    size = "M"
    color = "Red"
    unit_price_paise = 79900
    quantity = 2
    line_total_paise = 159800


class StockReservationFactory(DjangoModelFactory[StockReservation]):
    class Meta:
        model = StockReservation

    order = factory.SubFactory(OrderFactory)
    variant_id = factory.LazyFunction(uuid.uuid4)
    quantity = 2


class OrderStatusEventFactory(DjangoModelFactory[OrderStatusEvent]):
    class Meta:
        model = OrderStatusEvent

    order = factory.SubFactory(OrderFactory)
    to_status = "placed"
    actor_type = "customer"


class OutboxEventFactory(DjangoModelFactory[OutboxEvent]):
    class Meta:
        model = OutboxEvent

    type = "order.placed"
    aggregate_id = factory.LazyFunction(uuid.uuid4)
    version = 1
    payload = factory.LazyFunction(dict)


class PaymentFactory(DjangoModelFactory[Payment]):
    """A paid cash-on-delivery payment of the default order's total."""

    class Meta:
        model = Payment

    order = factory.SubFactory(OrderFactory)
    method = "cod"
    amount_paise = 159800
    status = "paid"
    captured_at = factory.LazyFunction(timezone.now)


class RefundFactory(DjangoModelFactory[Refund]):
    class Meta:
        model = Refund

    payment = factory.SubFactory(PaymentFactory)
    order = factory.SelfAttribute("payment.order")
    amount_paise = 50000
    requested_by = "admin"
