# views.py
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework import status

from ..utils.model_training import train_model
from ..models.cart_model import Cart
from ..models.user_model import User
from ..models.items_model import Item
from ..models.action_model import Action
from ..services.ids import parse_uuid
from ..services.interactions import ADD_TO_BAG
from ..services.prices import item_unit_price
from ..services.sizes import available_sizes
from django.db import transaction
from django.shortcuts import get_object_or_404

# Views that read the bag and write it back lock the user's row until commit. Two requests
# would otherwise each save their own copy of the items and lose the other's change. NO KEY,
# so that rows referring to the user can still be inserted meanwhile.


def _bag_item(item, entry):
    price = item_unit_price(item)
    return {
        "item_id": str(item.item_id),
        "title": item.title,
        "store": item.store,
        "price": item.price,
        # The number the order is charged at; the app adds these up for the
        # total instead of parsing display strings like "RS. 5,900.00".
        "unit_price": str(price) if price is not None else None,
        "image_url": item.image_url,
        "images": item.images,
        "link": item.product_link,
        "quantity": entry.get('quantity', 1),
        # The size the customer picked in the bag, or None until they pick.
        "size": entry.get('size'),
        "sizes": available_sizes(item),
    }


@api_view(['POST'])
@transaction.atomic
def add_to_cart(request):
    user_id = request.data.get('user_id')
    item_id = request.data.get('item_id')
    try:
        quantity = int(request.data.get('quantity', 1))
    except (TypeError, ValueError):
        return Response({"error": "quantity must be a whole number."}, status=status.HTTP_400_BAD_REQUEST)
    size = request.data.get('size')

    if parse_uuid(user_id) is None or parse_uuid(item_id) is None:
        return Response({"error": "user_id and item_id are required."}, status=status.HTTP_400_BAD_REQUEST)

    user = get_object_or_404(User.objects.select_for_update(no_key=True), user_id=user_id)
    item = get_object_or_404(Item, item_id=item_id)
    cart, _ = Cart.objects.get_or_create(user=user)

    # Adding an item that is already in the bag changes nothing (except a new
    # size). The bag quantity is the order quantity now, so a double tap or a
    # second swipe-up must not order two.
    new_items = []
    already_in_bag = False
    for entry in cart.items:
        if entry.get('item_id') == str(item_id):
            entry = dict(entry)
            if size:
                entry['size'] = str(size)
            already_in_bag = True
        new_items.append(entry)

    if not already_in_bag:
        entry = {'item_id': str(item_id), 'quantity': max(1, min(quantity, 10))}
        if size:
            entry['size'] = str(size)
        new_items.append(entry)

        # Record action for recommendation, once per item added.
        Action.objects.create(user_id=user_id, item_id=item_id, like_status=ADD_TO_BAG)
        # Like a swipe, a bagged item counts as seen, so the feed doesn't
        # serve it again.
        seen = list(user.seen_items or [])
        if str(item_id) not in seen:
            seen.append(str(item_id))
            User.objects.filter(user_id=user_id).update(seen_items=seen)
        train_model(user.preference_vector, item.embedding, 2)

    cart.items = new_items
    cart.save()

    entry = next(e for e in new_items if e.get('item_id') == str(item_id))
    return Response({"item": _bag_item(item, entry)}, status=status.HTTP_200_OK)


@api_view(['POST'])
@transaction.atomic
def set_cart_item_size(request):
    """Store the size picked on a bag card; Buy needs one for every item."""
    user_id = parse_uuid(request.data.get('user_id'))
    item_id = parse_uuid(request.data.get('item_id'))
    size = str(request.data.get('size') or '').strip()
    if user_id is None or item_id is None or not size:
        return Response({"error": "user_id, item_id and size are required."}, status=status.HTTP_400_BAD_REQUEST)

    user = get_object_or_404(User.objects.select_for_update(no_key=True), user_id=user_id)
    item = get_object_or_404(Item, item_id=item_id)
    if size not in available_sizes(item):
        return Response({"error": f"{size} is not a size of this item."}, status=status.HTTP_400_BAD_REQUEST)

    cart = get_object_or_404(Cart, user=user)
    new_items = []
    found = None
    for entry in cart.items:
        if entry.get('item_id') == str(item_id):
            entry = {**entry, 'size': size}
            found = entry
        new_items.append(entry)
    if found is None:
        return Response({"error": "This item is not in the bag."}, status=status.HTTP_404_NOT_FOUND)

    cart.items = new_items
    cart.save()
    return Response({"item": _bag_item(item, found)}, status=status.HTTP_200_OK)


@api_view(['POST'])
@transaction.atomic
def remove_from_cart(request):
    user_id = request.data.get('user_id')
    item_id = request.data.get('item_id')
    if parse_uuid(user_id) is None:
        return Response({"error": "user_id is required."}, status=status.HTTP_400_BAD_REQUEST)

    user = get_object_or_404(User.objects.select_for_update(no_key=True), user_id=user_id)
    cart = get_object_or_404(Cart, user=user)

    # Build new list excluding the removed item
    cart.items = [entry for entry in cart.items if entry.get('item_id') != str(item_id)]
    cart.save()

    return Response({"message": "Item removed from cart"}, status=status.HTTP_200_OK)


@api_view(['GET'])
def get_cart(request, user_id):
    user = get_object_or_404(User, user_id=user_id)
    cart, _ = Cart.objects.get_or_create(user=user)

    items_by_id = {
        str(item.item_id): item
        for item in Item.objects.filter(
            item_id__in=[entry['item_id'] for entry in cart.items if parse_uuid(entry.get('item_id'))]
        ).prefetch_related('variants')
    }
    response_items = [
        _bag_item(items_by_id[entry['item_id']], entry)
        for entry in cart.items
        if entry.get('item_id') in items_by_id
    ]

    return Response({
        "cart_id": str(cart.cart_id),
        "user_id": str(user.user_id),
        "items": response_items
    }, status=status.HTTP_200_OK)
