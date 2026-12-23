import re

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
from django.shortcuts import get_object_or_404


@api_view(['POST'])
def create_order_db(request):
    try:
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

        # Create order object
        order = Order.objects.create(
            user_id=user_id,
            user_name=user_name,
            payment_method=Order.PAYMENT_RAZORPAY,
            total_amount=total_amount,
            address_line=address_line,
            city=city,
            state=state,
            pincode=pincode,
            landmark=landmark
        )

        # Attach items
        for item_id in item_ids:
            item = get_object_or_404(Item, pk=item_id)
            order.items.add(item)

        return Response({'message': 'Order created successfully.', 'order_id': str(order.order_id)}, status=status.HTTP_201_CREATED)

    except Exception as e:
        return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


def _clean_phone(raw):
    phone = str(raw or '').strip()
    digits = re.sub(r'\D', '', phone)
    if len(digits) < 10 or len(digits) > 13:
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
    name = str(data.get('name') or user.name).strip()

    address_id = parse_uuid(data.get('address_id'))
    if address_id is not None:
        address = Address.objects.filter(address_id=address_id, user=user).first()
        if address is None:
            return Response({'error': 'That address was not found.'}, status=status.HTTP_404_NOT_FOUND)
    else:
        address = _AddressFields(data.get('address') or {})
        if not address.is_complete():
            return Response({'error': 'Add the full delivery address.'}, status=status.HTTP_400_BAD_REQUEST)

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
