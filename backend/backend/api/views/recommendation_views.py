import time

from django.utils import timezone
import math
import os
import re
import tempfile
import traceback
from django.core.exceptions import ValidationError
from django.http import Http404
from django.shortcuts import get_object_or_404
import joblib
import random
import numpy as np
import requests
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework import status
from rest_framework.exceptions import APIException
from sklearn.metrics.pairwise import cosine_similarity
from django.db.models import Count

from django.db import models

from ..services.ids import parse_uuid
from ..utils.item_cache import get_all_items_cached
from ..utils.request_input import is_vector
from ..models.items_model import Item
from ..models.action_model import Action
from ..models.action_model import User
from ..models.closets_model import Closet
from ..models.cart_model import Cart
from ..services.interactions import action_type
from drf_spectacular.utils import extend_schema
from decouple import config
import logging
logger = logging.getLogger(__name__)
MODEL_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), "model")
MODEL_PATH = os.path.join(MODEL_DIR, "saved_model.pkl")
TRAIN_COUNT_PATH = os.path.join(MODEL_DIR, "train_count.txt")
SUPABASE_MODEL=config("SUPABASE_MODEL")
SUPABASE_KEY=config("SUPABASE_KEY")
SUPABASE_BUCKET = config("SUPABASE_BUCKET")

model = joblib.load(MODEL_PATH)

# Items per feed request. The app asks for more when 4 cards are left.
FEED_BATCH_SIZE = 15
ITEM_SCHEMA = {
    "type": "object",
    "properties": {
        "item_id": {"type": "string"},
        "title": {"type": "string"},
        "store": {"type": "string"},
        "price": {"type": "string"},
        "image_url": {"type": "string"},
        "images": {
            "type": "array",
            "items": {"type": "string"}
        },
        "link": {"type": "string"},
        "embedding": {
            "type": "array",
            "items": {"type": "number"}
        },
        "sizes": {
            "type": "array",
            "items": {"type": "object"}
        }
    }
}

ERROR_SCHEMA = {
    "type": "object",
    "properties": {
        "error": {"type": "string"}
    }
}
def is_coord(cat):
    return bool(re.fullmatch(r"co[-\s]?ords?", cat.lower().strip()))
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "userid": {"type": "string"},
                "preference_vector": {
                    "type": "array",
                    "items": {"type": "number"}
                },
                "min_price": {"type": "number"},
                "max_price": {"type": "number"},
                "brands": {
                    "type": "array",
                    "items": {"type": "string"}
                },
                "products": {
                    "type": "array",
                    "items": {"type": "string"}
                },
                "gender": {"type": "string"},
                "exclude_ids": {
                    "type": "array",
                    "items": {"type": "string"}
                }
            }
        }
    },
    responses={
        200: {
            "type": "array",
            "items": ITEM_SCHEMA
        },
        500: ERROR_SCHEMA
    }
)
@api_view(['POST'])
def get_recommendations(request):
    start = time.time()
    user_id = request.data.get('userid')
    preference_vector = request.data.get('preference_vector')
    min_price = request.data.get('min_price')
    max_price = request.data.get('max_price')
    brands = request.data.get('brands')  # array of strings
    gender=request.data.get('gender')
    products = request.data.get('products') 
    exclude_ids = request.data.get('exclude_ids')
    # "Start swiping again" after the user has seen everything: serve items
    # they have already swiped, still skipping the ones in their deck now.
    include_seen = bool(request.data.get('include_seen'))
    if user_id and parse_uuid(user_id) is None:
        return Response({'error': 'userid must be a user id'}, status=400)
    if preference_vector and not is_vector(preference_vector):
        return Response({'error': 'preference_vector must be a list of numbers'}, status=400)
    if any(value and not isinstance(value, list) for value in (brands, products, exclude_ids)):
        return Response({'error': 'brands, products and exclude_ids must be lists'}, status=400)
    if gender and not isinstance(gender, str):
        return Response({'error': 'gender must be text'}, status=400)
    try:
        min_price = float(min_price) if min_price else None
        max_price = float(max_price) if max_price else None
    except (TypeError, ValueError, OverflowError):
        return Response({'error': 'min_price and max_price must be numbers'}, status=400)
    exclude_ids = set(str(i) for i in (exclude_ids or []) if i)

    # print(preference_vector)
    try:
        all_items = get_all_items_cached()
        print("Fetch items:", time.time() - start)
        t1 = time.time()
        if include_seen:
            seen_ids = set()
        else:
            # An unknown user has no seen list; .first() is None then.
            stored_seen = User.objects.filter(user_id=user_id or None).values_list("seen_items", flat=True).first()
            seen_ids = set(str(i) for i in (stored_seen or []))
        # seen_ids = set(user.seen_items or [])
        # print("seen="+seen_ids)
        
        filtered_items = []

        brand_set = set(
    b.lower() for b in brands if b and isinstance(b, str)
) if brands else None
        product_set = set(p.lower() for p in products if isinstance(p, str)) if products else None

        wants_coord = False
        if product_set:
            wants_coord = any(p in ["coord", "coords", "co-ord", "co ord"] for p in product_set)

        for item in all_items:
            iid = str(item.item_id)

            # ---- exclude seen / already sent ----
            if iid in seen_ids or iid in exclude_ids:
                continue

            # ---- gender filter ----
            if gender and gender.lower() == "men":
                if item.gender_l != "men":
                    continue
            else:
                if item.gender_l != "":
                    continue

            # ---- brand filter ----
            if brand_set and item.store_l not in brand_set:
                continue

            # ---- product filter ----
            if product_set:
                if wants_coord:
                    if not item.is_coord:
                        continue
                else:
                    if item.category_l not in product_set:
                        continue

            # ---- price filter ----
            if item.price_value is None:
                continue

            if min_price is not None and item.price_value < min_price:
                continue

            if max_price is not None and item.price_value > max_price:
                continue

            # ✅ passed all filters
            filtered_items.append(item)

        all_items = filtered_items
        print("Filtering:", time.time() - t1)
        if not all_items:
            # Nothing left for these filters: an empty list (not a 500 from
            # scoring zero items) lets the app show "You have seen it all".
            return Response([], status=200)
        if preference_vector and len(preference_vector) != len(all_items[0].embedding):
            return Response({'error': 'preference_vector has the wrong length'}, status=400)
        t2 = time.time()
        use_model = False
        # model_path=download_model_from_url(SUPABASE_MODEL, save_to_path=MODEL_PATH)
        # model_path=
        if os.path.exists(MODEL_PATH):
            print("✅ Model file exists")
        else:
            print("❌ Model file missing")

        if os.path.exists(TRAIN_COUNT_PATH):
            print("✅ Train count file exists")
        else:
            print("❌ Train count file missing")
        if os.path.exists(MODEL_PATH) and os.path.exists(TRAIN_COUNT_PATH):
            try:
                with open(TRAIN_COUNT_PATH, 'r') as f:
                    if int(f.read().strip()) >= 10:
                        use_model = True
            except:
                pass
        # # CASE 1: No preference vector or all 0s → cold start fallback
        if not preference_vector or sum(preference_vector) == 0 and use_model==False:
            random_items = random.sample(all_items, min(20, len(all_items)))
            return Response([serialize_item(item) for item in random_items], status=200)

        # CASE 2: Check if model exists and is trained enough
       
        # print(use_model)
        if use_model:
            
            # print(model_path)
            # model = joblib.load(model_path)
            user_vec = np.array(preference_vector)
            # print(user_vec)
            # Prepare combined input: [user_vec + item_embedding]
            X = [np.concatenate([user_vec, np.array(item.embedding)]) for item in all_items]
            scores = model.predict(X)
            top_indices = np.argsort(scores)[::-1][:FEED_BATCH_SIZE]
            selected_items = [all_items[i] for i in top_indices]
            # print(selected_items)
            print("Used Model")
        else:
            # Fallback to cosine similarity
            vectors = [item.embedding for item in all_items]
            user_vec = np.array(preference_vector).reshape(1, -1)
            item_matrix = np.array(vectors)
            sims = cosine_similarity(user_vec, item_matrix)[0]
            # Same batch size as the model path: a batch of 3 made the app
            # think the feed had run out.
            top_indices = sims.argsort()[::-1][:FEED_BATCH_SIZE]
            selected_items = [all_items[i] for i in top_indices]
            print("Used Cosine")

        # Add 3 exploration items
        # remaining_items = list(set(all_items) - set(selected_items))
        # exploration_items = random.sample(remaining_items, min(3, len(remaining_items)))

        final_items = selected_items
        print("Scoring:", time.time() - t2)
        t3 = time.time() 
        # + exploration_items
        # sent_ids = [str(i.item_id) for i in final_items]
        # new_seen = list(set(seen_ids).union(sent_ids))
        # if len(new_seen) > 1000:
        #     new_seen = new_seen[-1000:]

        # # Direct DB update (no re-save object)
        # User.objects.filter(user_id=user_id).update(seen_items=new_seen)
        return Response([serialize_item(item) for item in final_items], status=200)

    except Exception as e:
        logger.error("Error in get_recommendations", exc_info=True)
        return Response({'error': str(e)}, status=500)

def serialize_item(item):
    # Fetch all variants for this item
    # variants = item.variants.all()

    sizes = []
    # for v in variants:
    #     sizes.append({
    #         "size": v.size,
    #         "stock_quant": v.stock_quant
    #     })

    return {
        'item_id': str(item.item_id),
        'title': item.title,
        'store': item.store,
        'price': item.price,
        'image_url': item.image_url,
        'embedding': item.embedding,
        'sizes': sizes,
        'images':item.images,
        'link':item. product_link
    }

DECAY_TAU_DAYS = 7

ACTION_BASE_WEIGHTS = {
    "view": 0.1,
    "long_view": 0.3,
    "swipe_right": 1.0,
    "save": 2.0,
    "add_to_cart": 4.0,
    "purchase": 8.0,
    "dislike": -2.0,
    # Taking a like back from the Liked screen cancels the swipe-right.
    "unlike": -1.0,
}


def time_decay_weight(like_status, action_time):
    # like_status is the raw stored value ("True", "2", "1.5", ...); the
    # weights are keyed by readable names, so translate first.
    base = ACTION_BASE_WEIGHTS.get(action_type(like_status), 0.0)

    days_ago = (timezone.now() - action_time).total_seconds() / 86400

    decay = math.exp(-days_ago / DECAY_TAU_DAYS)

    return base * decay

@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "user_id": {"type": "string"},
                "preference_vector": {
                    "type": "array",
                    "items": {"type": "number"}
                }
            }
        }
    },
    responses={
        200: {
            "type": "object",
            "properties": {
                "new_vector": {
                    "type": "array",
                    "items": {"type": "number"}
                }
            }
        },
        400: ERROR_SCHEMA,
        404: ERROR_SCHEMA,
        500: ERROR_SCHEMA
    }
)
@api_view(["POST"])
def recalculateuservector(request):
    user_id = request.data.get("user_id")
    prev_vector = request.data.get("preference_vector")
    if not user_id:
        return Response({"error": "user_id required"}, status=400)
    if parse_uuid(user_id) is None:
        return Response({"error": "user_id must be a user id"}, status=400)
    if prev_vector and not is_vector(prev_vector):
        return Response({"error": "preference_vector must be a list of numbers"}, status=400)

    try:
        user = User.objects.get(user_id=user_id)

        actions = (
            Action.objects
            .filter(user=user)
            .select_related("item")
            .order_by("-liked_at")[:2000]  # cap history
        )

        if not actions:
            return Response({"error": "No actions found"}, status=404)

        # Items can be liked before they have an embedding.
        dim = next((len(act.item.embedding) for act in actions if act.item.embedding), None)
        if dim is None:
            return Response({"error": "No weighted signals"}, status=400)
        if prev_vector and len(prev_vector) != dim:
            return Response({"error": "preference_vector has the wrong length"}, status=400)

        vec = np.zeros(dim)
        total_weight = 0.0

        # ---- small bias to old vector ----
        if prev_vector:
            prev_vec = np.array(prev_vector)
            vec += 0.3 * prev_vec
            total_weight += 0.3

        # ---- process actions ----
        for act in actions:
            if not act.item.embedding:
                continue

            w = time_decay_weight(act.like_status, act.liked_at)

            if abs(w) < 0.01:  # ignore extremely old weak signals
                continue

            vec += w * np.array(act.item.embedding)
            total_weight += abs(w)

        if total_weight == 0:
            return Response({"error": "No weighted signals"}, status=400)

        # ---- normalize ----
        norm = np.linalg.norm(vec)
        if norm > 0:
            vec = vec / norm

        new_vec = vec.tolist()

        User.objects.filter(user_id=user_id).update(
            preference_vector=new_vec
        )

        return Response({"new_vector": new_vec}, status=200)

    except User.DoesNotExist:
        return Response({"error": "User not found"}, status=404)

    except Exception as e:
        print("❌ ERROR IN CALCULATEVECTOR")
        traceback.print_exc()
        return Response({"error": str(e)}, status=500)
    
def download_model_from_url(url, save_to_path=None):
    response = requests.get(url)
    if response.status_code == 200:
        save_path = save_to_path or tempfile.NamedTemporaryFile(delete=False, suffix=".pkl").name
        with open(save_path, "wb") as f:
            f.write(response.content)
        return save_path
    else:
        raise Exception(f"Failed to download model: {response.status_code}")
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "user_id": {"type": "string"},
                "closet_id": {"type": "string"}
            },
            "required": ["user_id", "closet_id"]
        }
    },
    responses={
        200: {
            "type": "array",
            "items": ITEM_SCHEMA
        },
        400: ERROR_SCHEMA,
        404: ERROR_SCHEMA,
        500: ERROR_SCHEMA
    }
)
@api_view(['POST'])
def discover_similar(request):
    """
    Recommend new items based on the overall style of items in a closet.
    Works purely on embedding similarity (no compatibility matrix).
    Excludes: items already in the closet + items user has already seen.
    """
    # Read outside the try below: a body that is too large is the caller's mistake, not a 500.
    user_id = request.data.get('user_id')
    closet_id = request.data.get("closet_id")
    try:

        if not user_id or not closet_id:
            return Response({"error": "user_id and closet_id are required"}, status=400)

        # ---- 1️⃣ Fetch user and seen items
        user = get_object_or_404(User, user_id=user_id)
        # Older requests could store ids that are not UUIDs, which the filter below rejects.
        seen_ids = set(filter(None, map(parse_uuid, user.seen_items or [])))

        # ---- 2️⃣ Fetch closet and items
        closet = get_object_or_404(Closet, closet_id=closet_id)
        closet_items = closet.items.exclude(embedding=None)

        men_count = 0
        neutral_count = 0

        for item in closet_items:
            if item.gender and item.gender.lower() == "men":
                men_count += 1
            else:
                neutral_count += 1

            if men_count > neutral_count:
                target_gender = "men"
            else:
                target_gender = "women"
        if not closet_items.exists():
            return Response({"error": "Closet has no items with embeddings"}, status=404)

        # ---- 3️⃣ Build closet embedding signature (mean of all item embeddings)
        closet_embeddings = [np.array(item.embedding) for item in closet_items]
        closet_vector = np.mean(closet_embeddings, axis=0).reshape(1, -1)

        # ---- 4️⃣ Exclude items already in the closet OR already seen by user
        all_items_qs = (
    Item.objects.exclude(embedding=None)
    .exclude(closets=closet)
    .exclude(item_id__in=seen_ids)
)

# ---- Apply gender-based filtering
        if target_gender == "men":
            all_items_qs = all_items_qs.filter(gender__iexact="men")
        else:
            all_items_qs = all_items_qs.filter(
                models.Q(gender__isnull=True) | models.Q(gender__exact="")
                )

        all_items = list(all_items_qs)  # ✅ Convert QuerySet to list for safe indexing

        if not all_items:
            return Response({"error": "No candidate items found"}, status=404)

        # ---- 5️⃣ Compute cosine similarity between closet vector and all other items
        item_matrix = np.array([i.embedding for i in all_items])
        sims = cosine_similarity(closet_vector, item_matrix)[0]

        # ---- 6️⃣ Rank by similarity score
        sorted_indices = sims.argsort()[::-1]

        # ---- 7️⃣ Diversify categories (avoid showing 15 shirts if closet has many shirts)
        closet_categories = set(i.product_category for i in closet_items if i.product_category)
        selected_items = []
        seen_categories = set()

        for idx in sorted_indices:
            item = all_items[int(idx)]  # ✅ Cast numpy.int64 → int
            category = item.product_category or "misc"

            # Encourage showing new categories
            if category not in closet_categories or len(seen_categories) >= len(closet_categories):
                selected_items.append(item)
                seen_categories.add(category)

            if len(selected_items) >= 15:
                break

        # Fallback: if not enough diverse categories
        if len(selected_items) < 15:
            for idx in sorted_indices:
                item = all_items[int(idx)]
                if item not in selected_items:
                    selected_items.append(item)
                if len(selected_items) >= 15:
                    break

        # ---- 8️⃣ Return serialized response
        return Response([serialize_item(i) for i in selected_items], status=200)

    except (Http404, APIException, ValidationError):
        raise  # answered with a 4xx
    except Exception as e:
        print("⚠️ Error in discover_similar:", e)
        return Response({"error": str(e)}, status=500)
    
@extend_schema(
    request=None,
    responses={
        200: {
            "type": "object",
            "properties": {
                "message": {"type": "string"},
                "total_deleted": {"type": "integer"},
                "details": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "store": {"type": "string"},
                            "title": {"type": "string"},
                            "kept": {"type": "string"},
                            "deleted": {
                                "type": "array",
                                "items": {"type": "string"}
                            }
                        }
                    }
                }
            }
        },
        500: ERROR_SCHEMA
    }
)
@api_view(["POST"])
def find_duplicate_images(request):
    """
    Removes duplicate items (same store + title) and updates Cart entries
    so no cart contains a deleted item_id.
    """
    try:
        # 1️⃣ Find duplicate groups
        dup_groups = (
            Item.objects.values("store", "title")
            .annotate(count=Count("item_id"))
            .filter(count__gt=1)
        )

        if not dup_groups.exists():
            return Response({"message": "No duplicates found"}, status=200)

        total_deleted = 0
        replacements = []  # for debugging/response

        for entry in dup_groups:
            store = entry["store"]
            title = entry["title"]

            items = list(Item.objects.filter(store=store, title=title).order_by("item_id"))

            # Pick the FIRST item as the primary
            primary_item = items[0]
            primary_id = str(primary_item.item_id)

            duplicates_to_delete = items[1:]  # all except the first

            duplicate_ids = [str(i.item_id) for i in duplicates_to_delete]

            # 2️⃣ Update all carts: replace duplicate item_ids with primary item_id
            carts = Cart.objects.all()
            for cart in carts:
                changed = False
                new_items = []

                for entry in cart.items:
                    iid = entry.get("item_id")
                    qty = entry.get("quantity", 1)

                    # If the cart has a duplicate item → replace with primary
                    if iid in duplicate_ids:
                        new_items.append({
                            "item_id": primary_id,
                            "quantity": qty
                        })
                        changed = True
                    else:
                        new_items.append(entry)

                if changed:
                    cart.items = new_items
                    cart.save()

            # 3️⃣ Delete the duplicate items
            for dup in duplicates_to_delete:
                dup.delete()
                total_deleted += 1

            replacements.append({
                "store": store,
                "title": title,
                "kept": primary_id,
                "deleted": duplicate_ids
            })

        return Response({
            "message": "Duplicate cleanup complete",
            "total_deleted": total_deleted,
            "details": replacements,
        }, status=200)

    except Exception as e:
        return Response({"error": str(e)}, status=500)