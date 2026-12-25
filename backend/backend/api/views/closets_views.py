from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework import status
from django.db import transaction
from django.shortcuts import get_object_or_404

from ..models.closets_model import Closet
from ..models.user_model import User
from ..models.items_model import Item
from ..models.action_model import Action
from ..models.cart_model import Cart
from ..services.ids import parse_uuid
from ..services.interactions import SAVE_TO_CLOSET
from ..utils.errors import error_answer
from ..utils.model_training import train_model
from drf_spectacular.utils import extend_schema

# Closets one save can name. The app sends the ones ticked in its list.
MAX_CLOSETS_PER_SAVE = 50

ERROR_SCHEMA = {
    "type": "object",
    "properties": {
        "error": {"type": "string"}
    }
}

CLOSET_ITEM_SCHEMA = {
    "type": "object",
    "properties": {
        "item_id": {"type": "string"},
        "title": {"type": "string"},
        "image_url": {"type": "string"},
        "price": {"type": "string"},
        "link": {"type": "string"}
    }
}

CLOSET_SCHEMA = {
    "type": "object",
    "properties": {
        "closet_id": {"type": "string"},
        "name": {"type": "string"},
        "items": {
            "type": "array",
            "items": CLOSET_ITEM_SCHEMA
        }
    }
}
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "user_id": {"type": "string"},
                "name": {"type": "string"}
            },
            "required": ["user_id", "name"]
        }
    },
    responses={
        201: {
            "type": "object",
            "properties": {
                "closet_id": {"type": "string"},
                "user_id": {"type": "string"},
                "name": {"type": "string"},
                "items": {
                    "type": "array",
                    "items": CLOSET_ITEM_SCHEMA
                }
            }
        },
        400: ERROR_SCHEMA
    }
)
@api_view(['POST'])
def create_closet(request):
    try:
        user_id = request.data.get('user_id')
        name = request.data.get('name')

        user = get_object_or_404(User, user_id=user_id)

        closet = Closet.objects.create(name=name)
        closet.users.add(user)

        return Response({
            "closet_id": str(closet.closet_id),
            "user_id": str(user.user_id),
            "name": closet.name,
            "items": []
        }, status=status.HTTP_201_CREATED)

    except Exception as e:
        return error_answer(e, status.HTTP_400_BAD_REQUEST)

@extend_schema(
    responses={
        200: {
            "type": "array",
            "items": CLOSET_SCHEMA
        },
        400: ERROR_SCHEMA
    }
)
@api_view(['GET'])
def get_user_closets(request, user_id):
    try:
        user = get_object_or_404(User, user_id=user_id)
        closets = Closet.objects.filter(users=user)

        result = []
        for closet in closets:
            items = closet.items.all()
            result.append({
                "closet_id": str(closet.closet_id),
                "name": closet.name,
                "items": [{
                    "item_id": str(item.item_id),
                    "title": item.title,
                    "image_url": item.image_url,
                    "price": item.price,
                    "link":item.product_link
                } for item in items]
            })

        return Response(result, status=status.HTTP_200_OK)

    except Exception as e:
        return error_answer(e, status.HTTP_400_BAD_REQUEST)

@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "closet_ids": {
                    "type": "array",
                    "items": {"type": "string"}
                },
                "item_id": {"type": "string"},
                "preference_vector": {
                    "type": "array",
                    "items": {"type": "number"}
                }
            },
            "required": ["closet_ids", "item_id"]
        }
    },
    responses={
        200: {
            "type": "object",
            "properties": {
                "message": {"type": "string"}
            }
        },
        400: ERROR_SCHEMA
    }
)
@api_view(['POST'])
def add_item_to_closets(request):
    try:
        closet_ids = request.data.get('closet_ids', [])
        item_id = request.data.get('item_id')
        preference_vector = request.data.get('preference_vector')
        if not closet_ids or not isinstance(closet_ids, list):
            return Response({"error": "closet_ids must be a non-empty list"}, status=status.HTTP_400_BAD_REQUEST)
        # A repeated id is one closet: each copy used to repeat all the work below.
        closet_ids = list(dict.fromkeys(map(str, closet_ids)))
        if len(closet_ids) > MAX_CLOSETS_PER_SAVE:
            return Response(
                {"error": f"Pick at most {MAX_CLOSETS_PER_SAVE} closets at a time."},
                status=status.HTTP_400_BAD_REQUEST
            )

        item = get_object_or_404(Item, item_id=item_id)
        # All are found before anything is written.
        closets = [get_object_or_404(Closet, closet_id=cid) for cid in closet_ids]

        with transaction.atomic():
            for closet in closets:
                closet.items.add(item)

            # One swipe for each collaborator, however many of these closets they are in.
            members = list(User.objects.filter(closets__in=closets).distinct())
            Action.objects.bulk_create(
                [Action(user=member, item=item, like_status=SAVE_TO_CLOSET) for member in members]
            )
            for member in members:
                seen = member.seen_items or []
                if str(item.item_id) not in seen:
                    member.seen_items = seen + [str(item.item_id)]
            User.objects.bulk_update(members, ['seen_items'])

        if members:
            train_model(preference_vector, item.embedding, 1.5)

        return Response(
            {"message": f"Item added to {len(closet_ids)} closet(s) and synced for all collaborators"},
            status=status.HTTP_200_OK
        )

    except Exception as e:
        return error_answer(e, status.HTTP_400_BAD_REQUEST)


def _nothing_to_list(response):
    """An error from add-collab, answered so that installed apps do not crash on it.

    Following an invite link, they add whatever comes back to the closet list unless it says
    "already_member": "True", and a body without "items" crashes them.
    """
    response.data['already_member'] = "True"
    return response


@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "closet_id": {"type": "string"},
                "user_id": {"type": "string"}
            },
            "required": ["closet_id", "user_id"]
        }
    },
    responses={
        200: {
            "type": "object",
            "properties": {
                "closet_id": {"type": "string"},
                "name": {"type": "string"},
                "already_member": {"type": "string"},
                "items": {
                    "type": "array",
                    "items": CLOSET_ITEM_SCHEMA
                }
            }
        },
        400: ERROR_SCHEMA
    }
)
@api_view(['POST'])
def add_collaborator(request):
    """
    Add a collaborator (user_id) to an existing closet and return full closet data.
    If the user is already a member, do not add again.
    """
    try:
        closet_id = request.data.get('closet_id')
        user_id = request.data.get('user_id')
        # print(closet_id)
        if not closet_id or not user_id:
            return _nothing_to_list(
                Response({"error": "closet_id and user_id are required"}, status=status.HTTP_400_BAD_REQUEST)
            )

        # fetch both entities
        closet = get_object_or_404(Closet, closet_id=closet_id)
        user = get_object_or_404(User, user_id=user_id)

        # check if user already in closet
        if closet.users.filter(user_id=user.user_id).exists():
            already_member = "True"
        else:
            closet.users.add(user)
            closet.save()
            already_member = "False"

        # fetch all items in this closet
        items = closet.items.all()

        # build closet data (same format as get_user_closets). Members' user_ids are
        # deliberately left out: anyone with the closet's invite link can call this, and a
        # user_id is enough to act as that user (AUTH-FINDINGS.md B4).
        closet_data = {
            "closet_id": str(closet.closet_id),
            "name": closet.name,
            "items": [
                {
                    "item_id": str(item.item_id),
                    "title": item.title,
                    "image_url": item.image_url,
                    "price": item.price, 
                    "link":item.product_link
                }
                for item in items
            ],
            "already_member": already_member  
        }

        return Response(closet_data, status=status.HTTP_200_OK)

    except Exception as e:
        return _nothing_to_list(error_answer(e, status.HTTP_400_BAD_REQUEST))
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "closet_id": {"type": "string"},
                "user_id": {"type": "string"}
            },
            "required": ["closet_id", "user_id"]
        }
    },
    responses={
        200: {
            "type": "object",
            "properties": {
                "message": {"type": "string"}
            }
        },
        400: ERROR_SCHEMA
    }
)
@api_view(['POST'])
def delete_closet(request):
    """
    Remove a user from a closet's collaborators.
    If this was the last user, delete the closet completely.
    """
    try:
        closet_id = request.data.get('closet_id')
        user_id = request.data.get('user_id')

        if not closet_id or not user_id:
            return Response({"error": "closet_id and user_id are required"}, status=status.HTTP_400_BAD_REQUEST)

        # get the closet and user
        closet = get_object_or_404(Closet, closet_id=closet_id)
        user = get_object_or_404(User, user_id=user_id)

        # if user not in this closet, just return gracefully
        if not closet.users.filter(user_id=user.user_id).exists():
            return Response({"message": "User not a member of this closet"}, status=status.HTTP_200_OK)

        # remove user from collaborators
        closet.users.remove(user)

        # if no collaborators left, delete the closet entirely
        if closet.users.count() == 0:
            closet.delete()
            return Response({
                "message": f"Closet {closet_id} deleted as last user removed."
            }, status=status.HTTP_200_OK)

        # otherwise just confirm removal. The other members' user_ids are not returned: joining
        # through add-collab and then leaving would otherwise list them (AUTH-FINDINGS.md B4).
        return Response({
            "message": f"User {user_id} removed from closet {closet_id}."
        }, status=status.HTTP_200_OK)

    except Exception as e:
        return error_answer(e, status.HTTP_400_BAD_REQUEST)
    
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "user_id": {"type": "string"},
                "closet_id": {"type": "string"},
                "item_ids": {
                    "type": "array",
                    "items": {"type": "string"}
                }
            },
            "required": ["user_id", "closet_id", "item_ids"]
        }
    },
    responses={
        200: {
            "type": "object",
            "properties": {
                "message": {"type": "string"},
                "added_item_ids": {
                    "type": "array",
                    "items": {"type": "string"}
                }
            }
        },
        400: ERROR_SCHEMA,
        500: ERROR_SCHEMA
    }
)
@api_view(['POST'])
@transaction.atomic
def add_closet_items_to_cart(request):
    """
    Add a specific list of items from a closet to the user's cart.
    Marks them as coming from 'closet' without altering the Cart model.
    """
    user_id = request.data.get("user_id")
    closet_id = request.data.get("closet_id")
    item_ids = request.data.get("item_ids", [])

    if not user_id or not closet_id or not isinstance(item_ids, list) or len(item_ids) == 0:
        return Response(
            {"error": "user_id, closet_id, and non-empty item_ids list are required"},
            status=status.HTTP_400_BAD_REQUEST
        )
    if not all(map(parse_uuid, item_ids)):
        return Response({"error": "item_ids must be item ids"}, status=status.HTTP_400_BAD_REQUEST)

    # Locked until commit, like every writer of the bag (cart_views.py).
    user = get_object_or_404(User.objects.select_for_update(no_key=True), user_id=user_id)
    closet = get_object_or_404(Closet, closet_id=closet_id)
    cart, _ = Cart.objects.get_or_create(user=user)

    # Validate that all provided items exist in the closet
    valid_items = closet.items.filter(item_id__in=item_ids)
    if not valid_items.exists():
        return Response(
            {"error": "None of the provided items are found in this closet"},
            status=status.HTTP_400_BAD_REQUEST
        )

    existing_ids = {str(i.get("item_id")) for i in cart.items}
    added_items = []
   
    for item in valid_items:
        if str(item.item_id) not in existing_ids:
            cart.items.append({
                "item_id": str(item.item_id),
                 "title": item.title,
                 "store": item.store,
                "price": item.price,
                "link":item.product_link,
                "image_url": item.image_url,
                "quantity": 1,
                "source": "closet"
            })
            added_items.append(str(item.item_id))

    if added_items:
        cart.save(update_fields=["items"])

    return Response({
        "message": f"{len(added_items)} item(s) added to cart from closet '{closet.name}'",
        "added_item_ids": added_items
    }, status=status.HTTP_200_OK)
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "user_id": {"type": "string"},
                "closet_id": {"type": "string"},
                "item_ids": {
                    "type": "array",
                    "items": {"type": "string"}
                }
            },
            "required": ["user_id", "closet_id", "item_ids"]
        }
    },
    responses={
        200: {
            "type": "object",
            "properties": {
                "message": {"type": "string"},
                "removed_item_ids": {
                    "type": "array",
                    "items": {"type": "string"}
                }
            }
        },
        400: ERROR_SCHEMA,
        404: ERROR_SCHEMA
    }
)
@api_view(['POST'])
def delete_items_from_closet(request):
    user_id = request.data.get("user_id")
    closet_id = request.data.get("closet_id")
    item_ids = request.data.get("item_ids", [])

    if not user_id or not closet_id or not item_ids:
        return Response(
            {"error": "user_id, closet_id and item_ids are required"},
            status=status.HTTP_400_BAD_REQUEST
        )

    if not isinstance(item_ids, list) or not all(map(parse_uuid, item_ids)):
        return Response({"error": "item_ids must be a list of item ids"}, status=status.HTTP_400_BAD_REQUEST)

    # validate user
    user = get_object_or_404(User, user_id=user_id)

    # validate closet & ownership
    closet = get_object_or_404(
        Closet.objects.prefetch_related("items"),
        closet_id=closet_id,
        users=user
    )

    # fetch items to remove
    items = Item.objects.filter(item_id__in=item_ids)

    if not items.exists():
        return Response(
            {"error": "No valid items found"},
            status=status.HTTP_404_NOT_FOUND
        )

    # remove items from M2M
    closet.items.remove(*items)

    return Response(
        {
            "message": "Items removed from closet",
            "removed_item_ids": list(items.values_list("item_id", flat=True))
        },
        status=status.HTTP_200_OK
    )