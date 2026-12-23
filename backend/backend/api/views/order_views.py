import re
import unicodedata
from decimal import Decimal, InvalidOperation

from django.db import transaction
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework import status
from ..models.address_model import Address
from ..models.items_model import Item
from ..models.order_model import Order
from ..models.user_model import User
from ..services.guests import is_guest
from ..services.ids import parse_uuid
from ..services.orders import OrderError, place_cod_order


@api_view(['POST'])
def create_order_db(request):
    data = request.data
    user_id = data.get('user_id')
    user_name = data.get('user_name')
    item_ids = data.get('item_ids', [])
    total_amount = data.get('total_amount')

    # Address fields
    address_line = data.get('address_line')
    city = data.get('city')
    state = data.get('state')
    pincode = data.get('pincode')
    landmark = data.get('landmark', None)

    if not all([user_id, user_name, item_ids, total_amount, address_line, city, state, pincode]):
        return Response({'error': 'Missing required fields.'}, status=status.HTTP_400_BAD_REQUEST)

    if parse_uuid(user_id) is None or not isinstance(item_ids, list) or not all(map(parse_uuid, item_ids)):
        return Response({'error': 'user_id and item_ids must be ids.'}, status=status.HTTP_400_BAD_REQUEST)
    try:
        total = Decimal(str(total_amount))
    except InvalidOperation:
        total = None
    # DECIMAL(10, 2)
    if total is None or not total.is_finite() or abs(total) >= Decimal('99999999.99'):
        return Response({'error': 'total_amount must be a number.'}, status=status.HTTP_400_BAD_REQUEST)

    # Every item is looked up before anything is written, so a bad id leaves no half order.
    items = list(Item.objects.filter(pk__in=item_ids))
    if len(items) != len(set(map(parse_uuid, item_ids))):
        return Response({'error': 'Item not found.'}, status=status.HTTP_404_NOT_FOUND)

    with transaction.atomic():
        order = Order.objects.create(
            user_id=user_id,
            user_name=user_name,
            payment_method=Order.PAYMENT_RAZORPAY,
            total_amount=total,
            address_line=address_line,
            city=city,
            state=state,
            pincode=pincode,
            landmark=landmark
        )
        # Attach items
        order.items.add(*items)

    return Response({'message': 'Order created successfully.', 'order_id': str(order.order_id)}, status=status.HTTP_201_CREATED)


MAX_ADDRESS_LINE = 1000


def _plain_text(raw):
    """``raw`` with the characters contacts and chat apps add to a number made plain.

    No-break spaces, typographic dashes, invisible direction marks, and digits of other scripts.
    """
    chars = []
    for char in unicodedata.normalize('NFKC', raw):
        category = unicodedata.category(char)
        if category == 'Cf':
            continue
        if category == 'Pd':
            char = '-'
        elif category == 'Nd':
            char = str(unicodedata.decimal(char))
        chars.append(char)
    return ''.join(chars)


def _clean_phone(raw):
    phone = _plain_text(str(raw or '')).strip()
    digits = re.sub(r'\D', '', phone)
    if len(digits) < 10 or len(digits) > 13 or not re.fullmatch(r'[0-9 ()+.-]+', phone):
        return None
    return phone


class _AddressFields:
    """The address fields an order copies, from the request body."""

    def __init__(self, data):
        self.address_line = str(data.get('address_line') or '').strip()
        self.landmark = str(data.get('landmark') or '').strip()
        self.city = str(data.get('city') or '').strip()
        self.state = str(data.get('state') or '').strip()
        self.pincode = str(data.get('pincode') or '').strip()

    def is_complete(self):
        return all([self.address_line, self.city, self.state, self.pincode])


@api_view(['POST'])
def place_cod_order_view(request):
    """Place a cash-on-delivery order; each brand gets an email with the details.

    Body: {user_id, name, phone, address_id | address: {address_line, landmark,
    city, state, pincode}, items: [{item_id, size, quantity}]}.
    """
    data = request.data
    user_id = parse_uuid(data.get('user_id'))
    if user_id is None:
        return Response({'error': 'user_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
    user = User.objects.filter(user_id=user_id).first()
    if user is None:
        return Response({'error': 'User not found.'}, status=status.HTTP_404_NOT_FOUND)
    if is_guest(user):
        return Response({'error': 'Sign in to place an order.'}, status=status.HTTP_403_FORBIDDEN)

    phone = _clean_phone(data.get('phone') or user.phone_number)
    if phone is None:
        return Response({'error': 'Add a phone number the brand can call.'}, status=status.HTTP_400_BAD_REQUEST)
    name = str(data.get('name') or '').strip() or user.name

    address_id = parse_uuid(data.get('address_id'))
    if address_id is not None:
        address = Address.objects.filter(address_id=address_id, user=user).first()
        if address is None:
            return Response({'error': 'That address was not found.'}, status=status.HTTP_404_NOT_FOUND)
    else:
        fields = data.get('address') or {}
        address = _AddressFields(fields) if isinstance(fields, dict) else None
        if address is None or not address.is_complete():
            return Response({'error': 'Add the full delivery address.'}, status=status.HTTP_400_BAD_REQUEST)
    # The one address column with no length limit of its own; it goes into the brand's email.
    if len(address.address_line) > MAX_ADDRESS_LINE:
        return Response({'error': 'The address is too long.'}, status=status.HTTP_400_BAD_REQUEST)

    try:
        orders = place_cod_order(
            user=user, name=name, phone=phone, address=address, raw_lines=data.get('items')
        )
    except OrderError as error:
        return Response({'error': error.message}, status=error.status)

    total = sum(order.total_amount for order in orders)
    return Response({
        'message': 'Order placed.',
        'total_amount': str(total),
        'orders': [_order_json(order) for order in orders],
    }, status=status.HTTP_201_CREATED)


def _order_json(order):
    lines = order.lines or []
    return {
        "order_id": str(order.order_id),
        "order_number": order.order_number,
        "store": order.store,
        "status": order.status,
        "payment_method": order.payment_method,
        "brand_notified": order.brand_notified_at is not None,
        "user_name": order.user_name,
        "total_amount": str(order.total_amount),
        "lines": lines,
        # Older orders have no line snapshot; fall back to the linked items.
        "items": [line.get('title') for line in lines] or [item.title for item in order.items.all()],
        "address": f"{order.address_line}, {order.city}, {order.state} - {order.pincode}",
        "landmark": order.landmark,
        "created_at": order.created_at.isoformat(),
    }


@api_view(['GET'])
def get_user_orders(request, user_id):
    orders = Order.objects.filter(user_id=user_id).prefetch_related('items').order_by('-created_at')
    return Response([_order_json(order) for order in orders])


@api_view(['GET'])
def get_all_orders(request):
    orders = Order.objects.all().prefetch_related('items').order_by('-created_at')
    return Response([_order_json(order) for order in orders])
