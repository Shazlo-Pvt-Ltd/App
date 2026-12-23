import os
import sys
from django.shortcuts import get_object_or_404
import numpy as np
import pandas as pd
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework import status
from django.conf import settings
from django.db import transaction
from django.db.models import F, Func, Value
# from model.recommendation_model_v2 import append_interaction_to_log
from ..models.action_model import Action
from ..models.user_model import User
from ..models.items_model import Item
from ..services.ids import parse_uuid
from ..services.interactions import LIKE, UNLIKE
BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.append(BASE_DIR)
from ..utils.model_training import train_model
from drf_spectacular.utils import extend_schema
ERROR_SCHEMA = {
    "type": "object",
    "properties": {
        "error": {"type": "string"}
    }
}

ITEM_SCHEMA = {
    "type": "object",
    "properties": {
        "item_id": {"type": "string"},
        "title": {"type": "string"},
        "store": {"type": "string"},
        "price": {"type": "string"},
        "image_url": {"type": "string"},
        "product_category": {"type": "string"},
        "link": {"type": "string"},
        "embedding": {
            "type": "array",
            "items": {"type": "number"}
        }
    }
}
# @api_view(['POST'])
# def save_action(request):
    # user_id = request.data.get('user_id')
    # item_id = request.data.get('item_id')
    # like_status = request.data.get('like_status')  # True/False
    # item_embedding = request.data.get('item_embedding')  # list[float]
    # current_pref = request.data.get('preference_vector')  # list[float]
      
#     if not user_id or not item_id or item_embedding is None or current_pref is None:
#         return Response({'error': 'Missing required fields'}, status=400)

#     # Create Action (no DB fetch needed)
#     Action.objects.create(
#         user_id=user_id,
#         item_id=item_id,
#         like_status=like_status
#     )

#     # Update preference vector
#     if like_status:
#         new_vector = [u + i for u, i in zip(current_pref, item_embedding)]
#     else:
#         new_vector = [u - i for u, i in zip(current_pref, item_embedding)]

#     # Save directly with update (no ORM fetch)
#     User.objects.filter(user_id=user_id).update(preference_vector=new_vector)

#     return Response({'message': 'Action saved and preference updated', 'new_vector': new_vector}, status=201)
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "user_id": {
                    "type": "string",
                    "example": "uuid-user-id"
                },
                "item_id": {
                    "type": "string",
                    "example": "uuid-item-id"
                },
                "like_status": {
                    "type": "boolean",
                    "example": True
                },
                "item_embedding": {
                    "type": "array",
                    "items": {"type": "number"},
                    "example": [0.12, 0.88, 0.44]
                },
                "preference_vector": {
                    "type": "array",
                    "items": {"type": "number"},
                    "example": [0.21, 0.65, 0.91]
                }
            },
            "required": [
                "user_id",
                "item_id",
                "like_status",
                "item_embedding",
                "preference_vector"
            ]
        }
    },
    responses={
        201: {
            "type": "object",
            "properties": {
                "message": {
                    "type": "string",
                    "example": "Action saved and model updated"
                }
            }
        },
        400: ERROR_SCHEMA,
        500: ERROR_SCHEMA
    }
)
@api_view(['POST'])
def save_action(request):
    user_id = request.data.get('user_id')
    item_id = request.data.get('item_id')
    like_status = request.data.get('like_status')  # True/False
    item_embedding = request.data.get('item_embedding')  # list[float]
    current_pref = request.data.get('preference_vector')
    if parse_uuid(user_id) is None or parse_uuid(item_id) is None:
        return Response({'error': 'user_id and item_id are required.'}, status=400)
    user = User.objects.filter(user_id=user_id).first()
    if user is None:
        return Response({'error': 'User not found.'}, status=404)
    item = Item.objects.filter(item_id=item_id).first()
    if item is None:
        return Response({'error': 'Item not found.'}, status=404)
    if like_status is None:
        return Response({'error': 'like_status is required.'}, status=400)
    item_id = str(item.item_id)

    # Save action to DB
    Action.objects.create(
        user_id=user_id,
        item_id=item_id,
        like_status=like_status
    )

    seen = user.seen_items or []
    if str(item_id) not in seen:
        seen.append(str(item_id))

    User.objects.filter(user_id=user_id).update(seen_items=seen)
    
    label = 1 if like_status else 0
    train_model(current_pref, item_embedding, label)

  
   

    TRAIN_COUNT_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "model", "train_count.txt")

    try:
        if os.path.exists(TRAIN_COUNT_PATH):
            with open(TRAIN_COUNT_PATH, 'r') as f:
                content = f.read().strip()
                count = int(content) if content else 0  # 🛠️ Handle empty file
        else:
            count = 0

        count += 1
        # if count%5==0:
        #     upload_model_to_supabase()
        with open(TRAIN_COUNT_PATH, 'w') as f:
            f.write(str(count))

    except Exception as e:
        print(f"⚠️ Failed to update training count: {e}")


    return Response({'message': 'Action saved and model updated'}, status=201)
@extend_schema(
    responses={
        200: {
            "type": "array",
            "items": ITEM_SCHEMA
        },
        404: {
            "type": "object",
            "properties": {
                "message": {
                    "type": "string",
                    "example": "No liked items found for this user."
                }
            }
        },
        500: ERROR_SCHEMA
    }
)
@api_view(['GET'])
def get_liked_items(request, user_id):
    if parse_uuid(user_id) is None:
        return Response({"error": "A valid user_id is required."}, status=status.HTTP_400_BAD_REQUEST)

    # The latest like-or-unlike per item decides whether it is still liked:
    # removing an item from the Liked screen stores an "unlike", and liking it
    # again later stores a new "True".
    latest_per_item = (
        Action.objects
        .filter(user_id=user_id, like_status__in=[LIKE, UNLIKE])
        .order_by('item_id', '-liked_at')
        .distinct('item_id')
        .select_related('item')
    )
    liked_actions = sorted(
        (action for action in latest_per_item if action.like_status == LIKE),
        key=lambda action: action.liked_at,
        reverse=True,
    )

    # An empty list, not a 404: the app shows its empty state for [] and used
    # to spin forever on the 404 body.
    data = []
    for action in liked_actions:
        item = action.item
        data.append({
                "item_id": str(item.item_id),
                "title": item.title,
                "store": item.store,
                "price": item.price,
                "image_url": item.image_url,
                "product_category": item.product_category,
                "embedding": item.embedding,
                "images": item.images,
                "link":item.product_link

        })

    return Response(data, status=status.HTTP_200_OK)


@api_view(['POST'])
@transaction.atomic
def remove_liked_item(request):
    """The ✕ on a Liked card: hide the item and count it against the taste vector."""
    user_id = parse_uuid(request.data.get('user_id'))
    item_id = parse_uuid(request.data.get('item_id'))
    if user_id is None or item_id is None:
        return Response({"error": "user_id and item_id are required."}, status=status.HTTP_400_BAD_REQUEST)

    # Locked until commit, so that the second of two taps sees what the first one stored.
    user = get_object_or_404(User.objects.select_for_update(no_key=True), user_id=user_id)
    item = get_object_or_404(Item, item_id=item_id)

    # Only take back a like that is still there: a double tap or a retry must
    # not count against the item twice.
    latest = (
        Action.objects.filter(user=user, item=item, like_status__in=[LIKE, UNLIKE])
        .order_by('-liked_at')
        .values_list('like_status', flat=True)
        .first()
    )
    if latest != LIKE:
        return Response({"message": "Not in liked items"}, status=status.HTTP_200_OK)

    Action.objects.create(user=user, item=item, like_status=UNLIKE)
    if user.total_likes > 0:
        User.objects.filter(user_id=user_id, total_likes__gt=0).update(total_likes=F('total_likes') - 1)

    # Same online model update a left swipe makes (label 0).
    train_model(user.preference_vector, item.embedding, 0)

    return Response({"message": "Removed from liked items"}, status=status.HTTP_200_OK)

