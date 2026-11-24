"""order_place: the cart becomes orders, in one transaction.

One checkout makes one order per vendor (they are separate deliveries), all sharing a
checkout_group_id. Everything below happens in a single database transaction, so a failure at
any step leaves nothing behind: no order, no reserved stock, a full cart.

    1. lock the person's row            two checkouts by one person take turns
    2. a repeat of the key?             return the orders it made, change nothing
    3. address is theirs and servable   not_found / not_serviceable
    4. lock the cart, read its lines    cart_empty / cart_changed
    5. price every line from the catalog as it is now, split by vendor
    6. lock the stock rows (ascending), check ALL lines   stock_unavailable lists every short one
    7. per vendor: the order, its items, its history, its reservations, its outbox event
    8. empty the cart

The prices, the commission and the delivery fee are all read or worked out here on the server.
The app sends only an address, a payment method and a key.
"""

import uuid
from datetime import datetime, timedelta

from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone

from shazlo.catalog.graphql import Variant, images_of, variants_of
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.selectors import is_buyable, vendor_ids_blocked
from shazlo.core.exceptions import ApplicationError
from shazlo.integrations.razorpay import online_payments_ready
from shazlo.orders.errors import vendor_not_approved
from shazlo.orders.inventory import StockLocks, stock_check, stock_lock, stock_reserve
from shazlo.orders.models import Cart, CartItem, Order, OrderItem, OrderStatusEvent
from shazlo.orders.notifications import Kind, notify_after_commit
from shazlo.orders.numbers import order_number
from shazlo.orders.outbox import outbox_add
from shazlo.orders.pricing import PricedLine, PricingError, price_order, split_by_vendor
from shazlo.orders.services import locked_cart
from shazlo.orders.states import Actor, OrderStatus, PaymentMethod
from shazlo.users.models import Address, User
from shazlo.users.selectors import pincode_is_serviceable

MAX_KEY_LENGTH = 64
MAX_NOTE_LENGTH = 300
# Money columns are 32-bit integers, and so is GraphQL's Int: an order above this (about
# Rs 2.1 crore) is refused cleanly instead of failing in the database.
MAX_ORDER_PAISE = 2**31 - 1
# OrderItem.size and .color hold this many characters; the catalog does not bound them.
MAX_LABEL_LENGTH = 40


class _Line:
    """A cart line read at checkout: the product and variant as the catalog has them now, and the
    commission rate it is sold at (a buyable product always has one)."""

    def __init__(
        self, product: CatalogItem, variant: Variant, quantity: int, commission_bps: int
    ) -> None:
        self.product, self.variant, self.quantity = product, variant, quantity
        self.commission_bps = commission_bps


def _invalid(field: str, message: str) -> ApplicationError:
    return ApplicationError(
        "Invalid order", {"code": "validation_error", "fields": {field: message}}
    )


def _payment_method(value: str) -> PaymentMethod:
    try:
        return PaymentMethod(value)
    except ValueError:
        raise _invalid("paymentMethod", "Unknown payment method") from None


def _check_available(method: PaymentMethod) -> None:
    """Refuse a method that cannot be used now. Checked after the key lookup, so a repeat of a
    checkout made before online payment was switched off still returns its orders."""
    if method is PaymentMethod.ONLINE:
        if not settings.ONLINE_PAYMENTS_ENABLED:
            raise ApplicationError(
                "Online payment is not available", {"code": "online_payments_disabled"}
            )
        if not online_payments_ready():  # on, but a key is missing: fail before touching stock
            raise ApplicationError(
                "Online payment is not available right now", {"code": "payment_unavailable"}
            )


def order_place(
    user: User,
    *,
    address_id: uuid.UUID,
    payment_method: str,
    idempotency_key: str,
    note: str = "",
    now: datetime | None = None,
) -> list[Order]:
    """Place the person's cart as orders. Returns them, one per vendor, in a stable order.

    Calling again with the same key returns the same orders and changes nothing, so the app can
    retry after a dropped connection without ordering twice.
    """
    key = idempotency_key.strip()
    if not key or len(key) > MAX_KEY_LENGTH or "\x00" in key:
        raise _invalid("idempotencyKey", f"Use 1 to {MAX_KEY_LENGTH} characters")
    if len(note) > MAX_NOTE_LENGTH:
        raise _invalid("note", f"At most {MAX_NOTE_LENGTH} characters")
    if "\x00" in note:  # Postgres text cannot hold it: refuse rather than fail with a 500
        raise _invalid("note", "Remove the control characters")
    method = _payment_method(payment_method)
    placed_at = now or timezone.now()

    with transaction.atomic():
        # 1. One checkout at a time per person. This also makes the repeat check below safe.
        # NO KEY UPDATE serialises checkouts just the same, but does not block rows that only
        # reference the person (a swipe from another device) for the length of the checkout.
        User.objects.select_for_update(no_key=True).get(pk=user.pk)

        # 2. A repeat of this key returns what it made.
        existing = _orders_for_key(user, key)
        if existing:
            return existing
        _check_available(method)

        # 3. The address must be theirs, and in an area we deliver to.
        address = Address.objects.filter(pk=address_id, user=user).first()
        if address is None:
            raise ApplicationError("Not found", {"code": "not_found"})
        if not pincode_is_serviceable(address.pincode):
            raise ApplicationError(
                "We do not deliver to this pincode yet", {"code": "not_serviceable"}
            )

        # 4 and 5. The cart as it is now, priced from the catalog and split by vendor.
        lines = _read_lines(locked_cart(user))
        by_variant = {str(line.variant.id): line for line in lines}
        groups = split_by_vendor(
            [
                PricedLine(
                    vendor_id=str(line.product.vendor_id),
                    variant_id=str(line.variant.id),
                    unit_price_paise=line.variant.price_paise,
                    quantity=line.quantity,
                    commission_bps=line.commission_bps,
                )
                for line in lines
            ]
        )

        # 6. Stock for the whole cart, or nothing. Rows are locked in ascending id order.
        wanted = {line.variant.id: line.quantity for line in lines}
        locks = stock_lock(wanted)
        stock_check(locks, wanted)

        # 7. One order per vendor.
        checkout_group_id = uuid.uuid4()
        orders = [
            _create_order(
                user=user,
                address=address,
                method=method,
                key=key,
                note=note.strip(),
                checkout_group_id=checkout_group_id,
                placed_at=placed_at,
                group=group,
                by_variant=by_variant,
                locks=locks,
            )
            for group in groups
        ]

        # 8. The cart has become orders.
        CartItem.objects.filter(cart__user=user).delete()
        return orders


def _orders_for_key(user: User, key: str) -> list[Order]:
    return list(
        Order.objects.filter(customer=user, idempotency_key=key)
        .prefetch_related("items")
        .order_by("number")
    )


def _read_lines(cart: Cart) -> list[_Line]:
    rows = list(
        CartItem.objects.filter(cart=cart).select_related("product").order_by("created_at", "id")
    )
    blocked = vendor_ids_blocked(r.product.vendor_id for r in rows if r.product.vendor_id)
    lines: list[_Line] = []
    changed: list[str] = []
    refused: list[str] = []  # lines of a vendor that may not sell right now
    for row in rows:
        product = row.product
        variant = next((v for v in variants_of(product) if v.id == row.variant_id), None)
        if product.status != CatalogItem.Status.APPROVED or variant is None:
            changed.append(str(row.variant_id))
            continue
        if product.vendor_id in blocked:
            refused.append(str(row.variant_id))
            continue
        commission = product.commission_bps
        if not is_buyable(product) or commission is None:
            raise ApplicationError(
                "This product cannot be bought here",
                {"code": "not_buyable", "productId": str(product.pk)},
            )
        lines.append(_Line(product, variant, row.quantity, commission))
    if refused:
        # All or nothing, like every other reason a line cannot be bought: the app removes
        # these lines and the person checks out again.
        raise vendor_not_approved(variantIds=refused)
    if not lines and not changed:
        raise ApplicationError("Your cart is empty", {"code": "cart_empty"})
    if changed:
        # Silently dropping them would charge for less than the person thinks they are buying.
        raise ApplicationError(
            "Some items in your cart are no longer available",
            {"code": "cart_changed", "variantIds": changed},
        )
    return lines


def _first_image_url(product: CatalogItem) -> str:
    images = images_of(product)
    return images[0].url if images else ""


def _next_number(placed_at: datetime) -> str:
    with connection.cursor() as cursor:
        cursor.execute("SELECT nextval('order_number_seq')")
        row = cursor.fetchone()
    if row is None:
        raise RuntimeError("order_number_seq returned nothing")
    return order_number(timezone.localtime(placed_at).year, int(row[0]))


def _address_snapshot(address: Address) -> dict[str, str]:
    return {
        "recipient_name": address.recipient_name,
        "phone": address.phone,
        "line1": address.line1,
        "line2": address.line2,
        "landmark": address.landmark,
        "city": address.city,
        "state": address.state,
        "pincode": address.pincode,
    }


def _create_order(
    *,
    user: User,
    address: Address,
    method: PaymentMethod,
    key: str,
    note: str,
    checkout_group_id: uuid.UUID,
    placed_at: datetime,
    group: list[PricedLine],
    by_variant: dict[str, _Line],
    locks: StockLocks,
) -> Order:
    try:
        totals = price_order(group, delivery_fee_paise=settings.ORDER_DELIVERY_FEE_PAISE)
    except PricingError as error:
        # For example one vendor's products carry different commission rates because a rate
        # change is still travelling through the catalog copy. Asking again a moment later works.
        raise ApplicationError(
            "Prices are being updated, please try again in a moment",
            {"code": "catalog_updating"},
        ) from error
    if max(totals.subtotal_paise, totals.total_paise) > MAX_ORDER_PAISE:
        raise ApplicationError(
            "This order is too large to place at once", {"code": "order_too_large"}
        )

    lines = [by_variant[line.variant_id] for line in group]
    expires_at = (
        placed_at + timedelta(minutes=settings.ONLINE_PAYMENT_TIMEOUT_MINUTES)
        if method is PaymentMethod.ONLINE
        else None
    )
    order = Order.objects.create(
        number=_next_number(placed_at),
        customer=user,
        vendor_id=uuid.UUID(group[0].vendor_id),
        vendor_name=lines[0].product.vendor_name,
        checkout_group_id=checkout_group_id,
        idempotency_key=key,
        status=OrderStatus.PLACED.value,
        payment_method=method.value,
        subtotal_paise=totals.subtotal_paise,
        delivery_fee_paise=totals.delivery_fee_paise,
        discount_paise=totals.discount_paise,
        total_paise=totals.total_paise,
        commission_bps=totals.commission_bps,
        commission_paise=totals.commission_paise,
        vendor_net_paise=totals.vendor_net_paise,
        price_versions={str(line.product.pk): line.product.version for line in lines},
        customer_name=address.recipient_name,
        customer_phone=address.phone,
        address_snapshot=_address_snapshot(address),
        note=note,
        placed_at=placed_at,
    )
    OrderItem.objects.bulk_create(
        [
            OrderItem(
                order=order,
                variant_id=line.variant.id,
                product_id=line.product.pk,
                title=line.product.title,
                size=(line.variant.size or "")[:MAX_LABEL_LENGTH],
                color=(line.variant.color or "")[:MAX_LABEL_LENGTH],
                image_url=_first_image_url(line.product),
                unit_price_paise=line.variant.price_paise,
                quantity=line.quantity,
                line_total_paise=line.variant.price_paise * line.quantity,
                returnable=line.product.returnable,
                return_window_days=line.product.return_window_days,
            )
            for line in lines
        ]
    )
    OrderStatusEvent.objects.create(
        order=order,
        from_status="",
        to_status=OrderStatus.PLACED.value,
        actor_type=Actor.CUSTOMER.value,
        actor_id=user.pk,
    )
    stock_reserve(
        order,
        {line.variant.id: line.quantity for line in lines},
        locks,
        expires_at=expires_at,
    )
    outbox_add(order, "order.placed", full=True)
    notify_after_commit(order, Kind.PLACED)
    return order
