"""Placing a cash-on-delivery order: one order, and one email, per store."""
import uuid
from collections import OrderedDict
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from ..models.action_model import Action
from ..models.cart_model import Cart
from ..models.items_model import Item
from ..models.order_model import Order
from ..models.user_model import User
from .ids import parse_uuid
from .interactions import PURCHASE
from .order_email import send_order_email
from .prices import item_unit_price
from .sizes import available_sizes

MAX_QUANTITY = 10


class OrderError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


def unit_price(item):
    price = item_unit_price(item)
    if price is None or price <= 0:
        raise OrderError(f"{item.title} has no price, so it can't be ordered yet.")
    return price


def _clean_lines(raw_lines):
    if not isinstance(raw_lines, list) or not raw_lines:
        raise OrderError("Add at least one item to the order.")
    cleaned = OrderedDict()
    for raw in raw_lines:
        if not isinstance(raw, dict):
            raise OrderError("Each item needs an item_id, a size and a quantity.")
        item_id = parse_uuid(raw.get('item_id'))
        size = str(raw.get('size') or '').strip()
        try:
            quantity = int(raw.get('quantity', 1))
        except (TypeError, ValueError):
            quantity = 0
        if item_id is None:
            raise OrderError("Each item needs an item_id.")
        if not size:
            raise OrderError("Pick a size for every item.")
        if not 1 <= quantity <= MAX_QUANTITY:
            raise OrderError(f"Quantity must be between 1 and {MAX_QUANTITY}.")
        if str(item_id) in cleaned:
            raise OrderError("The same item is in the order twice.")
        cleaned[str(item_id)] = {'size': size, 'quantity': quantity}
    return cleaned


def place_cod_order(*, user, name, phone, address, raw_lines):
    """Save the orders and email each brand. Returns the saved orders.

    ``address`` is an Address (or anything with the same fields). Emails are
    sent after the database commit; a failed email leaves
    ``brand_notified_at`` empty for `manage.py send_order_emails`.
    """
    wanted = _clean_lines(raw_lines)
    items = {
        str(item.item_id): item
        for item in Item.objects.filter(item_id__in=list(wanted)).select_related('brand_id').prefetch_related('variants')
    }
    missing = [item_id for item_id in wanted if item_id not in items]
    if missing:
        raise OrderError("Some items in your bag are no longer available. Remove them and try again.")

    by_store = OrderedDict()
    for item_id, choice in wanted.items():
        item = items[item_id]
        if choice['size'] not in available_sizes(item):
            raise OrderError(f"{choice['size']} is not a size of {item.title}.")
        by_store.setdefault((item.store or 'Shazlo').strip(), []).append((item, choice))

    orders = []
    with transaction.atomic():
        # Only what is still in the bag can be ordered, checked under a lock.
        # Placing an order empties those lines, so a retry after a timeout
        # (the order went through, the app never heard back) is refused
        # instead of placing and emailing everything a second time.
        # The user's row first, as every writer of the bag does.
        User.objects.select_for_update(no_key=True).filter(pk=user.pk).first()
        cart = Cart.objects.select_for_update().filter(user=user).first()
        in_bag = {entry.get('item_id') for entry in (cart.items if cart else [])}
        if any(item_id not in in_bag for item_id in wanted):
            raise OrderError(
                "These items are no longer in your bag. If you just placed this order, it went through.",
                status=409,
            )

        # Each order emails a brand, who then phones the customer. Requests are not
        # authenticated, so cap what one account can send. Counted under the user's lock.
        recent = Order.objects.filter(
            user_id=user.user_id, payment_method=Order.PAYMENT_COD,
            created_at__gte=timezone.now() - timedelta(days=1),
        ).count()
        if recent + len(by_store) > settings.COD_ORDERS_PER_DAY:
            raise OrderError("You have reached today's order limit. Try again tomorrow.", status=429)

        for store, picks in by_store.items():
            lines = []
            total = Decimal('0.00')
            for item, choice in picks:
                price = unit_price(item)
                total += price * choice['quantity']
                lines.append({
                    'item_id': str(item.item_id),
                    'title': item.title,
                    'store': item.store,
                    'size': choice['size'],
                    'quantity': choice['quantity'],
                    'unit_price': str(price),
                    'price': item.price,
                    'image_url': item.image_url,
                    'link': item.product_link,
                })
            brand = next((item.brand_id for item, _ in picks if item.brand_id_id), None)
            order_id = uuid.uuid4()
            order = Order.objects.create(
                order_id=order_id,
                order_number=f"SHZ-{timezone.now().year}-{order_id.hex[:8].upper()}",
                user_id=user.user_id,
                user_name=name,
                phone=phone,
                lines=lines,
                store=store,
                brand=brand,
                payment_method=Order.PAYMENT_COD,
                status=Order.STATUS_PLACED,
                notified_email='',
                address_line=address.address_line,
                city=address.city,
                state=address.state,
                pincode=address.pincode,
                landmark=address.landmark or None,
                total_amount=total,
            )
            order.items.add(*[item for item, _ in picks])
            Action.objects.bulk_create([
                Action(user=user, item=item, like_status=PURCHASE) for item, _ in picks
            ])
            orders.append(order)

        cart.items = [entry for entry in cart.items if entry.get('item_id') not in wanted]
        cart.save()

    for order in orders:
        send_order_email(order)
    return orders
