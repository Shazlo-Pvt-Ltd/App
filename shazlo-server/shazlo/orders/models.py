"""Cart, stock, orders and their history (docs/04-database-design.md tables 18 to 24).

Payments, refunds and returns arrive in later checkpoints of Phase 5. Everything here follows
the rules in states.py, pricing.py and stock.py, and the database repeats the important ones as
CHECK and UNIQUE constraints, so a bug in a service cannot store an order that does not add up.
"""

import enum
import uuid

from django.conf import settings
from django.db import models
from django.db.models import F, Q
from django.utils import timezone

from shazlo.catalog.models import CatalogItem
from shazlo.core.models import BaseModel
from shazlo.orders.attempt_rules import AttemptReason, AttemptStatus
from shazlo.orders.states import (
    Actor,
    OrderStatus,
    PaymentMethod,
    PaymentStatus,
    RefundStatus,
    ReservationStatus,
    ReturnStatus,
)

MAX_QUANTITY = 20  # per line


def _choices(enum_class: type[enum.Enum]) -> list[tuple[str, str]]:
    return [(member.value, member.value) for member in enum_class]


def _one_of(field: str, enum_class: type[enum.Enum]) -> Q:
    return Q(**{f"{field}__in": [member.value for member in enum_class]})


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


class Inventory(models.Model):
    """Stock of one variant. `reserved` is promised to orders that have not shipped yet."""

    # A plain id, not a foreign key: variants live inside the product's JSON list.
    variant_id = models.UUIDField(primary_key=True)
    product = models.ForeignKey(CatalogItem, on_delete=models.CASCADE, related_name="+")
    vendor_id = models.UUIDField()
    on_hand = models.PositiveIntegerField()
    reserved = models.PositiveIntegerField(default=0)
    # Bumped on every change, so the vendor-admin service can tell a stale count from a fresh one.
    version = models.PositiveIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "inventory"
        constraints = [
            models.CheckConstraint(
                condition=Q(reserved__lte=F("on_hand")),
                name="inventory_reserved_within_on_hand",
            ),
        ]
        indexes = [
            models.Index(fields=["vendor_id"], name="inventory_vendor_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.variant_id}: {self.on_hand} on hand, {self.reserved} reserved"


class Order(BaseModel):
    """One vendor's part of a checkout. A cart with two vendors makes two orders that share a
    checkout_group_id. Money is whole paise, and every figure here is a snapshot taken when the
    order was placed: later price or commission changes never touch it."""

    number = models.CharField(max_length=24, unique=True)
    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="orders"
    )
    vendor_id = models.UUIDField()
    vendor_name = models.CharField(max_length=120, blank=True)  # as it was when ordered
    checkout_group_id = models.UUIDField(db_index=True)
    # The app's key for this checkout. A repeat of the same key returns the same orders.
    idempotency_key = models.CharField(max_length=64)

    status = models.CharField(
        max_length=20, choices=_choices(OrderStatus), default=OrderStatus.PLACED.value
    )
    payment_method = models.CharField(max_length=20, choices=_choices(PaymentMethod))
    payment_status = models.CharField(
        max_length=20, choices=_choices(PaymentStatus), default=PaymentStatus.PENDING.value
    )

    subtotal_paise = models.PositiveIntegerField()
    delivery_fee_paise = models.PositiveIntegerField(default=0)
    discount_paise = models.PositiveIntegerField(default=0)
    total_paise = models.PositiveIntegerField()
    commission_bps = models.PositiveSmallIntegerField()
    commission_paise = models.PositiveIntegerField()
    vendor_net_paise = models.PositiveIntegerField()
    # {product_id: catalog version} the prices were read at, to explain a price later.
    price_versions = models.JSONField(default=dict)

    # Who and where, copied so the order still reads right after an address is edited or an
    # account is deleted (personal fields are blanked then, the money stays).
    customer_name = models.CharField(max_length=120)
    customer_phone = models.CharField(max_length=16)
    address_snapshot = models.JSONField(default=dict)
    note = models.CharField(max_length=300, blank=True)

    placed_at = models.DateTimeField(default=timezone.now, db_index=True)
    confirmed_at = models.DateTimeField(null=True, blank=True)
    shipped_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.CharField(max_length=10, choices=_choices(Actor), blank=True)
    cancel_reason = models.CharField(max_length=200, blank=True)
    reminder_sent_at = models.DateTimeField(null=True, blank=True)
    # When the unpaid-online timer last asked Razorpay about this order and left it alone (it
    # could not tell, or the money needs a person). It looks at the least recently asked first,
    # so such orders cannot block every newer one behind them.
    payment_checked_at = models.DateTimeField(null=True, blank=True)
    courier = models.CharField(max_length=60, blank=True)
    tracking_ref = models.CharField(max_length=80, blank=True)
    # Bumped on every change. Events carry it, so a receiver ignores one that arrives late.
    version = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [
            # One key per person per vendor part: repeating a checkout finds these rows.
            models.UniqueConstraint(
                fields=["customer", "idempotency_key", "vendor_id"],
                name="order_one_per_checkout_key",
            ),
            models.CheckConstraint(
                condition=_one_of("status", OrderStatus), name="order_status_is_known"
            ),
            models.CheckConstraint(
                condition=_one_of("payment_method", PaymentMethod),
                name="order_payment_method_is_known",
            ),
            models.CheckConstraint(
                condition=_one_of("payment_status", PaymentStatus),
                name="order_payment_status_is_known",
            ),
            models.CheckConstraint(
                condition=Q(
                    total_paise=F("subtotal_paise") + F("delivery_fee_paise") - F("discount_paise")
                ),
                name="order_total_adds_up",
            ),
            models.CheckConstraint(
                condition=Q(commission_paise__lte=F("subtotal_paise"))
                & Q(vendor_net_paise=F("subtotal_paise") - F("commission_paise")),
                name="order_commission_and_net_add_up",
            ),
            models.CheckConstraint(
                condition=Q(commission_bps__lte=10000),
                name="order_commission_at_most_100_percent",
            ),
        ]
        indexes = [
            models.Index(fields=["customer", "-placed_at"], name="order_customer_recent_idx"),
            models.Index(fields=["vendor_id", "status"], name="order_vendor_status_idx"),
            # The timers look for orders by status and age.
            models.Index(fields=["status", "placed_at"], name="order_status_age_idx"),
        ]

    def __str__(self) -> str:
        return self.number


_ATTEMPT_CLOSED = [s.value for s in AttemptStatus if s is not AttemptStatus.OPEN]
_ATTEMPT_ENDED_BY_REASON = [
    AttemptStatus.REJECTED.value,
    AttemptStatus.CANCELLED.value,
    AttemptStatus.EXPIRED.value,
]


class CheckoutAttempt(BaseModel):
    """Checkout in two steps (ADR 0006): start stores the quote the person reviews, and confirm
    places exactly that quote or nothing. The orders it places use the attempt's id as their
    idempotency key, so order_one_per_checkout_key also stops a second set of orders."""

    customer = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="checkout_attempts"
    )
    # The app's key for the start. A repeat with the same key returns this attempt.
    idempotency_key = models.CharField(max_length=64)
    intent = models.CharField(max_length=64)  # attempt_rules.intent_of: what start was asked for
    payment_method = models.CharField(max_length=20, choices=_choices(PaymentMethod))
    # The quote: lines with their unit prices, each vendor's figures, the total, the address
    # copied as it was, and the note. Confirm compares the cart with it, never the reverse.
    snapshot = models.JSONField()
    status = models.CharField(
        max_length=12, choices=_choices(AttemptStatus), default=AttemptStatus.OPEN.value
    )
    reason = models.CharField(max_length=24, choices=_choices(AttemptReason), blank=True)
    reason_extra = models.JSONField(default=dict, blank=True)  # e.g. the short stock lines
    checkout_group_id = models.UUIDField(null=True, blank=True)  # the orders, once committed
    expires_at = models.DateTimeField()
    decided_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["customer", "idempotency_key"], name="checkout_attempt_one_per_key"
            ),
            # Start supersedes the open one under the person's lock; this is the last defence.
            models.UniqueConstraint(
                fields=["customer"],
                condition=Q(status=AttemptStatus.OPEN.value),
                name="checkout_attempt_one_open",
            ),
            models.CheckConstraint(
                condition=Q(reason="") | _one_of("reason", AttemptReason),
                name="checkout_attempt_reason_is_known",
            ),
            models.CheckConstraint(
                condition=_one_of("payment_method", PaymentMethod),
                name="checkout_attempt_payment_method_is_known",
            ),
            # Lists every status, so it also refuses an unknown one.
            models.CheckConstraint(
                condition=(Q(status=AttemptStatus.OPEN.value) & Q(decided_at__isnull=True))
                | (Q(status__in=_ATTEMPT_CLOSED) & Q(decided_at__isnull=False)),
                name="checkout_attempt_decided_when_closed",
            ),
            models.CheckConstraint(
                condition=(Q(status__in=_ATTEMPT_ENDED_BY_REASON) & ~Q(reason=""))
                | (~Q(status__in=_ATTEMPT_ENDED_BY_REASON) & Q(reason="")),
                name="checkout_attempt_reason_when_ended",
            ),
            models.CheckConstraint(
                condition=Q(status=AttemptStatus.COMMITTED.value, checkout_group_id__isnull=False)
                | (~Q(status=AttemptStatus.COMMITTED.value) & Q(checkout_group_id__isnull=True)),
                name="checkout_attempt_orders_when_committed",
            ),
        ]
        indexes = [
            # The expiry sweep looks for open attempts by age.
            models.Index(
                fields=["expires_at"],
                condition=Q(status=AttemptStatus.OPEN.value),
                name="checkout_attempt_open_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.pk} ({self.status})"


class OrderItem(models.Model):
    """One variant in an order, with the title, size and price as they were when it was placed."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="items")
    variant_id = models.UUIDField()
    product_id = models.UUIDField()  # plain id: the catalog row may change or go
    title = models.CharField(max_length=200)
    size = models.CharField(max_length=40, blank=True)
    color = models.CharField(max_length=40, blank=True)
    image_url = models.URLField(max_length=500, blank=True)
    unit_price_paise = models.PositiveIntegerField()
    quantity = models.PositiveSmallIntegerField()
    line_total_paise = models.PositiveIntegerField()
    # The product's return policy at the time, so a later change cannot take a return away.
    returnable = models.BooleanField(default=False)
    return_window_days = models.PositiveSmallIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["order", "variant_id"], name="order_item_one_per_variant"
            ),
            models.CheckConstraint(
                condition=Q(quantity__gte=1) & Q(quantity__lte=MAX_QUANTITY),
                name="order_item_quantity_between_1_and_20",
            ),
            models.CheckConstraint(
                condition=Q(line_total_paise=F("unit_price_paise") * F("quantity")),
                name="order_item_line_total_adds_up",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.quantity} x {self.title}"


class OrderStatusEvent(models.Model):
    """The history of an order: every move, who made it and why. Append only."""

    id = models.BigAutoField(primary_key=True)
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="events")
    from_status = models.CharField(max_length=20, blank=True)  # empty for the first event
    to_status = models.CharField(max_length=20, choices=_choices(OrderStatus))
    actor_type = models.CharField(max_length=10, choices=_choices(Actor))
    actor_id = models.UUIDField(null=True, blank=True)
    reason = models.CharField(max_length=200, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        # The history in the order it happened (ids only go up). Without it a read that forgets
        # ORDER BY gets the rows in whatever order Postgres returns them.
        ordering = ["id"]
        indexes = [models.Index(fields=["order", "id"], name="order_event_order_idx")]

    def __str__(self) -> str:
        return f"{self.order_id}: {self.from_status or '-'} -> {self.to_status}"


class StockReservation(models.Model):
    """Units of one variant held for one order, until it ships, is cancelled or expires."""

    id = models.BigAutoField(primary_key=True)
    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="reservations")
    variant_id = models.UUIDField()
    quantity = models.PositiveSmallIntegerField()
    status = models.CharField(
        max_length=10, choices=_choices(ReservationStatus), default=ReservationStatus.HELD.value
    )
    expires_at = models.DateTimeField(null=True, blank=True)  # only unpaid online orders expire
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["order", "variant_id"], name="reservation_one_per_variant"
            ),
            models.CheckConstraint(
                condition=Q(quantity__gte=1), name="reservation_quantity_positive"
            ),
            models.CheckConstraint(
                condition=_one_of("status", ReservationStatus), name="reservation_status_is_known"
            ),
        ]
        indexes = [
            models.Index(
                fields=["expires_at"],
                condition=Q(status="held"),
                name="reservation_held_expiry_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.quantity} x {self.variant_id} ({self.status})"


class OutboxEvent(models.Model):
    """A fact to tell the vendor-admin service, written in the same transaction as the change it
    describes, so a change and its announcement exist together or not at all.
    shazlo/orders/publisher.py sends them, in version order for each order."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    type = models.CharField(max_length=60)
    aggregate_id = (
        models.UUIDField()
    )  # the order the event is about (customer.deleted: the customer)
    version = models.PositiveIntegerField()  # the order's version when it happened
    payload = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)
    published_at = models.DateTimeField(null=True, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True, blank=True)  # empty: send as soon as due
    # A publisher's claim on the row while it sends, so no other publisher sends it at the same
    # time. A claim, not a lock: no lock is held across the network call.
    claimed_until = models.DateTimeField(null=True, blank=True)
    # Every try failed, or the receiver refused it. It is kept, and holds back its order's later
    # events, until an admin sends it again (the "retry" action in the Django admin).
    failed_at = models.DateTimeField(null=True, blank=True)
    # A database default too, so code from before this column (during a deploy) can still insert.
    last_error = models.CharField(max_length=300, blank=True, default="", db_default="")

    class Meta:
        indexes = [
            models.Index(
                fields=["created_at"],
                condition=Q(published_at__isnull=True),
                name="outbox_unpublished_idx",
            ),
            models.Index(fields=["aggregate_id", "version"], name="outbox_aggregate_idx"),
        ]

    def __str__(self) -> str:
        return f"{self.type} {self.aggregate_id} v{self.version}"


class Return(BaseModel):
    """A customer's request to send items back after delivery, and what the vendor decided."""

    order = models.ForeignKey(Order, on_delete=models.CASCADE, related_name="returns")
    status = models.CharField(
        max_length=10, choices=_choices(ReturnStatus), default=ReturnStatus.REQUESTED.value
    )
    reason = models.CharField(max_length=300)
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    decline_reason = models.CharField(max_length=300, blank=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=_one_of("status", ReturnStatus), name="return_status_is_known"
            ),
            # A decided return has a time; a declined one says why.
            models.CheckConstraint(
                condition=Q(status="requested", resolved_at__isnull=True)
                | Q(status__in=["approved", "declined"], resolved_at__isnull=False),
                name="return_resolved_only_when_decided",
            ),
            models.CheckConstraint(
                condition=~Q(status="declined") | ~Q(decline_reason=""),
                name="return_declined_has_a_reason",
            ),
        ]

    def __str__(self) -> str:
        return f"return of {self.order_id} ({self.status})"


class ReturnItem(models.Model):
    id = models.BigAutoField(primary_key=True)
    return_request = models.ForeignKey(Return, on_delete=models.CASCADE, related_name="items")
    order_item = models.ForeignKey(OrderItem, on_delete=models.PROTECT, related_name="+")
    quantity = models.PositiveSmallIntegerField()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["return_request", "order_item"], name="return_item_one_per_order_item"
            ),
            models.CheckConstraint(
                condition=Q(quantity__gte=1), name="return_item_quantity_positive"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.quantity} x {self.order_item_id}"


class Payment(BaseModel):
    """Money taken for an order: cash or UPI collected on delivery, or an online payment.

    Cash and UPI rows are written by an admin marking the payment collected (`reference` is the
    receipt or UPI transaction). Online rows carry the provider's ids. A checkout with several
    vendors has one Razorpay order and one Payment row per order, all with the same
    provider_order_id."""

    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="payments")
    method = models.CharField(max_length=20, choices=_choices(PaymentMethod))
    provider = models.CharField(max_length=20, blank=True)  # "razorpay", or empty for manual
    provider_order_id = models.CharField(max_length=64, blank=True, db_index=True)
    provider_payment_id = models.CharField(max_length=64, blank=True)
    reference = models.CharField(max_length=80, blank=True)
    amount_paise = models.PositiveIntegerField()
    status = models.CharField(
        max_length=20, choices=_choices(PaymentStatus), default=PaymentStatus.PENDING.value
    )
    captured_at = models.DateTimeField(null=True, blank=True)
    raw = models.JSONField(default=dict, blank=True)  # the provider's last message, for support

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=_one_of("status", PaymentStatus), name="payment_status_is_known"
            ),
            models.CheckConstraint(
                condition=_one_of("method", PaymentMethod), name="payment_method_is_known"
            ),
            # A provider payment id is used once per order: a replayed webhook finds it.
            models.UniqueConstraint(
                fields=["provider_payment_id", "order"],
                condition=~Q(provider_payment_id=""),
                name="payment_provider_id_once_per_order",
            ),
            # At most one payment counts as paid per order: two admins cannot both collect.
            models.UniqueConstraint(
                fields=["order"], condition=Q(status="paid"), name="payment_one_paid_per_order"
            ),
            models.CheckConstraint(
                condition=~Q(status="paid") | Q(captured_at__isnull=False),
                name="payment_paid_has_a_time",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.method} {self.amount_paise} for {self.order_id} ({self.status})"


class Refund(BaseModel):
    """Money going back to the customer. Cash and UPI refunds are paid by hand and marked
    processed; online ones are sent through the provider."""

    payment = models.ForeignKey(Payment, on_delete=models.PROTECT, related_name="refunds")
    order = models.ForeignKey(Order, on_delete=models.PROTECT, related_name="refunds")
    amount_paise = models.PositiveIntegerField()
    status = models.CharField(
        max_length=10, choices=_choices(RefundStatus), default=RefundStatus.PENDING.value
    )
    reason = models.CharField(max_length=300, blank=True)
    requested_by = models.CharField(max_length=10, choices=_choices(Actor))
    provider_refund_id = models.CharField(max_length=64, blank=True)
    reference = models.CharField(max_length=80, blank=True)
    processed_at = models.DateTimeField(null=True, blank=True)
    # Set while one worker is sending this refund to the provider, so two workers never both
    # send it. A claim older than a few minutes belongs to a worker that died.
    send_claimed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(amount_paise__gt=0), name="refund_amount_positive"),
            models.CheckConstraint(
                condition=_one_of("status", RefundStatus), name="refund_status_is_known"
            ),
            models.CheckConstraint(
                condition=~Q(status="processed") | Q(processed_at__isnull=False),
                name="refund_processed_has_a_time",
            ),
            models.UniqueConstraint(
                fields=["provider_refund_id"],
                condition=~Q(provider_refund_id=""),
                name="refund_provider_id_unique",
            ),
        ]

    def __str__(self) -> str:
        return f"refund {self.amount_paise} of {self.order_id} ({self.status})"


class WebhookEvent(models.Model):
    """A webhook from a payment provider that has already been handled.

    The provider's event id is the primary key, so a replay (providers retry until they get an
    answer) fails to insert and is recognised as a duplicate, even when two copies arrive at the
    same moment."""

    event_id = models.CharField(max_length=80, primary_key=True)
    provider = models.CharField(max_length=20)
    type = models.CharField(max_length=60)
    payload = models.JSONField()
    # processed, ignored, malformed, unknown_payment, unknown_refund, amount_mismatch,
    # second_payment
    outcome = models.CharField(max_length=30, blank=True)
    received_at = models.DateTimeField(auto_now_add=True, db_index=True)

    def __str__(self) -> str:
        return f"{self.provider} {self.type} {self.event_id}"
