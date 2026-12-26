"""order_place: the cart becomes orders, in one transaction.

One checkout makes one order per vendor (they are separate deliveries), all sharing a
checkout_group_id. Everything below happens in a single database transaction, so a failure at
any step leaves nothing behind: no order, no reserved stock, a full cart.

    1. lock the person's row            two checkouts by one person take turns;
                                        account_deleted if the account was deleted meanwhile
    2. a repeat of the key?             return the orders it made, change nothing
    3. address is theirs and servable   not_found / not_serviceable
    4. lock the cart, read its lines    cart_empty / cart_changed (which also takes the withdrawn
                                        lines out, so the next checkout can go through)
    5. price every line from the catalog as it is now, split by vendor
    6. lock the stock rows (ascending), check ALL lines   stock_unavailable lists every short one
    7. per vendor: the order, its items, its history, its reservations, its outbox event
    8. empty the cart

The prices, the commission and the delivery fee are all read or worked out here on the server.
The app sends only an address, a payment method and a key.

Checkout attempts (attempts.py) use the same steps: start runs 3 to 5 and stores the result,
confirm runs 4 to 8 against what start stored.
"""

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta

from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone

from shazlo.auth.identity import InvalidToken
from shazlo.catalog.graphql import Variant, images_of
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.selectors import is_buyable, vendor_ids_blocked
from shazlo.core.exceptions import ApplicationError
from shazlo.integrations.razorpay import online_payments_ready
from shazlo.orders.errors import LinesWithdrawn, vendor_not_approved
from shazlo.orders.inventory import StockLocks, stock_check, stock_lock, stock_reserve
from shazlo.orders.models import Cart, CartItem, Order, OrderItem, OrderStatusEvent
from shazlo.orders.notifications import Kind, notify_after_commit
from shazlo.orders.numbers import order_number
from shazlo.orders.outbox import outbox_add
from shazlo.orders.pricing import (
    OrderTotals,
    PricedLine,
    PricingError,
    price_order,
    split_by_vendor,
)
from shazlo.orders.selectors import line_variant
from shazlo.orders.services import cart_drop_withdrawn, locked_cart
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


@dataclass(frozen=True)
class CartQuote:
    """The locked cart priced as it is now: one group of lines per vendor, with its totals."""

    groups: list[tuple[list[_Line], OrderTotals]]

    @property
    def total_paise(self) -> int:
        return sum(totals.total_paise for _, totals in self.groups)


@dataclass(frozen=True)
class CheckoutRequest:
    key: str
    method: PaymentMethod
    note: str  # trimmed


def _invalid(field: str, message: str) -> ApplicationError:
    return ApplicationError(
        "Invalid order", {"code": "validation_error", "fields": {field: message}}
    )


def _payment_method(value: str) -> PaymentMethod:
    try:
        return PaymentMethod(value)
    except ValueError:
        raise _invalid("paymentMethod", "Unknown payment method") from None


def checkout_request(idempotency_key: str, payment_method: str, note: str) -> CheckoutRequest:
    """What the app sent, checked before anything is locked."""
    key = idempotency_key.strip()
    if not key or len(key) > MAX_KEY_LENGTH or "\x00" in key:
        raise _invalid("idempotencyKey", f"Use 1 to {MAX_KEY_LENGTH} characters")
    if len(note) > MAX_NOTE_LENGTH:
        raise _invalid("note", f"At most {MAX_NOTE_LENGTH} characters")
    if "\x00" in note:  # Postgres text cannot hold it: refuse rather than fail with a 500
        raise _invalid("note", "Remove the control characters")
    return CheckoutRequest(key=key, method=_payment_method(payment_method), note=note.strip())


def payment_method_check(method: PaymentMethod) -> None:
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


def payment_methods_accepted() -> list[PaymentMethod]:
    """The methods payment_method_check lets through now, so the app offers no other
    (publicConfig.paymentMethods)."""
    return [
        method
        for method in PaymentMethod
        if method is not PaymentMethod.ONLINE or online_payments_ready()
    ]


def serviceable_check(pincode: str) -> None:
    if not pincode_is_serviceable(pincode):
        raise ApplicationError("We do not deliver to this pincode yet", {"code": "not_serviceable"})


def deliverable_address(user: User, address_id: uuid.UUID) -> Address:
    """The person's own address, in an area we deliver to."""
    address = Address.objects.filter(pk=address_id, user=user).first()
    if address is None:
        raise ApplicationError("Not found", {"code": "not_found"})
    serviceable_check(address.pincode)
    return address


def lock_person(user: User) -> None:
    """One checkout at a time per person. NO KEY UPDATE serialises checkouts just the same, but
    does not block rows that only reference the person (a swipe from another device).

    The request was let in by a plain read (current_user), and an account deletion may have
    held this row since. Postgres re-checks the filter on a row it waited for, so a deleted
    account is refused here with the answer current_user gives the next request."""
    try:
        User.objects.select_for_update(no_key=True).get(
            pk=user.pk, is_active=True, deleted_at__isnull=True
        )
    except User.DoesNotExist:
        raise InvalidToken("account_deleted") from None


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
    request = checkout_request(idempotency_key, payment_method, note)
    placed_at = now or timezone.now()

    with withdrawn_lines_dropped(user), transaction.atomic():
        # 1. One checkout at a time per person. This also makes the repeat check below safe.
        lock_person(user)

        # 2. A repeat of this key returns what it made.
        existing = orders_for_key(user, request.key)
        if existing:
            return existing
        payment_method_check(request.method)

        # 3. The address must be theirs, and in an area we deliver to.
        address = deliverable_address(user, address_id)

        # 4 and 5. The cart as it is now, priced from the catalog and split by vendor.
        quote = cart_quote(user)

        # 6 to 8.
        return orders_create(
            user,
            quote,
            request=request,
            address=address_snapshot(address),
            checkout_group_id=uuid.uuid4(),
            placed_at=placed_at,
        )


@contextmanager
def withdrawn_lines_dropped(user: User) -> Iterator[None]:
    """If the checkout inside is refused because of withdrawn lines, take them out of the cart
    before passing the refusal on. Goes around the checkout's transaction, not inside it: the
    refusal rolls that back."""
    try:
        yield
    except LinesWithdrawn as error:
        cart_drop_withdrawn(user, error.variant_ids)
        raise


def orders_for_key(user: User, key: str) -> list[Order]:
    return list(
        Order.objects.filter(customer=user, idempotency_key=key)
        .prefetch_related("items")
        .order_by("number")
    )


def cart_quote(user: User) -> CartQuote:
    """Steps 4 and 5: lock the cart, read its lines, and price them by vendor."""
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
    return CartQuote(
        groups=[([by_variant[p.variant_id] for p in group], _price(group)) for group in groups]
    )


def orders_create(
    user: User,
    quote: CartQuote,
    *,
    request: CheckoutRequest,
    address: dict[str, str],
    checkout_group_id: uuid.UUID,
    placed_at: datetime,
) -> list[Order]:
    """Steps 6 to 8: the quoted cart becomes orders. Runs in the caller's transaction, with the
    person and the cart already locked by it."""
    # 6. Stock for the whole cart, or nothing. Rows are locked in ascending id order.
    wanted = {line.variant.id: line.quantity for lines, _ in quote.groups for line in lines}
    locks = stock_lock(wanted)
    stock_check(locks, wanted)

    # 7. One order per vendor.
    orders = []
    for lines, totals in quote.groups:
        order = _create_order(
            user=user,
            address=address,
            request=request,
            checkout_group_id=checkout_group_id,
            placed_at=placed_at,
            lines=lines,
            totals=totals,
            locks=locks,
        )
        orders.append(order)

    # 8. The cart has become orders.
    CartItem.objects.filter(cart__user=user).delete()
    return orders


def _read_lines(cart: Cart) -> list[_Line]:
    rows = list(
        CartItem.objects.filter(cart=cart).select_related("product").order_by("created_at", "id")
    )
    blocked = vendor_ids_blocked(r.product.vendor_id for r in rows if r.product.vendor_id)
    lines: list[_Line] = []
    withdrawn: list[uuid.UUID] = []
    refused: list[str] = []  # lines of a vendor that may not sell right now
    for row in rows:
        product = row.product
        variant = line_variant(row)
        if variant is None:
            withdrawn.append(row.variant_id)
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
    if withdrawn:
        # Dropping them without a word would send less than the person thinks they are buying.
        raise LinesWithdrawn(withdrawn)
    if not lines:
        raise ApplicationError("Your cart is empty", {"code": "cart_empty"})
    return lines


def _price(group: list[PricedLine]) -> OrderTotals:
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
    return totals


def first_image_url(product: CatalogItem) -> str:
    images = images_of(product)
    return images[0].url if images else ""


def _next_number(placed_at: datetime) -> str:
    with connection.cursor() as cursor:
        cursor.execute("SELECT nextval('order_number_seq')")
        row = cursor.fetchone()
    if row is None:
        raise RuntimeError("order_number_seq returned nothing")
    return order_number(timezone.localtime(placed_at).year, int(row[0]))


def address_snapshot(address: Address) -> dict[str, str]:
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


def _reservation_expiry(method: PaymentMethod, placed_at: datetime) -> datetime | None:
    if method is not PaymentMethod.ONLINE:
        return None
    return placed_at + timedelta(minutes=settings.ONLINE_PAYMENT_TIMEOUT_MINUTES)


def _create_order(
    *,
    user: User,
    address: dict[str, str],
    request: CheckoutRequest,
    checkout_group_id: uuid.UUID,
    placed_at: datetime,
    lines: list[_Line],
    totals: OrderTotals,
    locks: StockLocks,
) -> Order:
    order = Order.objects.create(
        number=_next_number(placed_at),
        customer=user,
        vendor_id=uuid.UUID(str(lines[0].product.vendor_id)),
        vendor_name=lines[0].product.vendor_name,
        checkout_group_id=checkout_group_id,
        idempotency_key=request.key,
        status=OrderStatus.PLACED.value,
        payment_method=request.method.value,
        subtotal_paise=totals.subtotal_paise,
        delivery_fee_paise=totals.delivery_fee_paise,
        discount_paise=totals.discount_paise,
        total_paise=totals.total_paise,
        commission_bps=totals.commission_bps,
        commission_paise=totals.commission_paise,
        vendor_net_paise=totals.vendor_net_paise,
        price_versions={str(line.product.pk): line.product.version for line in lines},
        customer_name=address["recipient_name"],
        customer_phone=address["phone"],
        address_snapshot=address,
        note=request.note,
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
                image_url=first_image_url(line.product),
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
        expires_at=_reservation_expiry(request.method, placed_at),
    )
    outbox_add(order, "order.placed", when=placed_at, full=True)
    notify_after_commit(order, Kind.PLACED)
    return order
