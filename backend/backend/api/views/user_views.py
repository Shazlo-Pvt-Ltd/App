import datetime
import hashlib
import uuid
import numpy as np
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework import status
from django.contrib.auth.hashers import make_password, check_password
from django.db import connection, transaction
from ..models.items_model import Item
from ..models.user_model import User
from ..services.guests import is_guest, merge_guest_into
from ..services.ids import parse_uuid
from ..utils.request_input import is_number
from google.oauth2 import id_token
from google.auth.transport import requests
from google.auth import exceptions as google_exceptions
from rest_framework.decorators import api_view
from rest_framework.response import Response
from rest_framework import status
from decouple import config
from drf_spectacular.utils import extend_schema
GOOGLE_CLIENT_ID=config('GOOGLE_CLIENT_ID')


USER_RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "user_id": {"type": "string"},
        "name": {"type": "string"},
        "email": {"type": "string"},
        "phone_number": {"type": "string"},
        "gender": {"type": "string"},
        "rewards": {"type": "integer"},
        "preference_vector": {
            "type": "array",
            "items": {"type": "number"}
        }
    }
}

def find_google_user(google_id):
    # Not .get(): duplicates made by the old sign-in race would fail every later sign-in.
    return User.objects.filter(google_id=google_id).order_by('joined_on', 'user_id').first()


@transaction.atomic
def link_google_account(shadow_user_id, google_id, email, name):
    """The user for a Google account seen for the first time: the guest sent, else a new one."""
    guest = None
    if shadow_user_id:
        # Locked until commit, so that only one request can claim the guest.
        guest = User.objects.select_for_update().filter(user_id=shadow_user_id).first()

    # Two first sign-ins of one Google account without a shared guest have no row to lock, and
    # used to create two accounts. This lock is held until commit.
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [google_id])

    # A second request for the same Google account may have linked it while this one waited.
    user = find_google_user(google_id)
    if user is not None:
        return user

    if guest is not None and is_guest(guest):
        # ------------------------------------------------
        # CASE 2: Merge into the guest (shadow) user
        # ------------------------------------------------
        print("Merging Google with shadow user")
        guest.name = name
        guest.email = email
        guest.google_id = google_id
        guest.is_shadow = False
        guest.save()
        return guest

    # ------------------------------------------------
    # CASE 3: Create new user. Also taken when the user_id sent is a
    # registered account, which is never merged into (AUTH-FINDINGS.md A2).
    # ------------------------------------------------
    print("Creating new Google user")
    return User.objects.create(
        name=name,
        email=email,
        google_id=google_id,
        is_shadow=False
    )


@api_view(['POST'])
def google_login(request):

    token = request.data.get("id_token")
    shadow_user_id = request.data.get("user_id")

    if not token or not isinstance(token, str):
        return Response({"error": "id_token required"}, status=400)

    try:
        idinfo = id_token.verify_oauth2_token(
            token,
            requests.Request(),
            GOOGLE_CLIENT_ID
        )

        email = idinfo["email"]
        # Google leaves the name out for some accounts, and the column requires one.
        name = str(idinfo.get("name") or email.split("@")[0])[:255]
        google_id = idinfo["sub"]

    except google_exceptions.TransportError:
        # Google's certificates could not be fetched: nothing is wrong with the token.
        return Response({"error": "Could not reach Google. Please try again."}, status=503)
    except (ValueError, KeyError, google_exceptions.GoogleAuthError):
        # A wrong issuer raises GoogleAuthError, not ValueError.
        return Response({"error": "Invalid Google token"}, status=400)

    # ------------------------------------------------
    # CASE 1: Existing Google user already registered
    # ------------------------------------------------
    user = find_google_user(google_id)
    if user is not None:
        print("Existing Google user login")
        # Bring the guest's swipes, bag and closets into the existing account.
        if merge_guest_into(shadow_user_id, user):
            user.refresh_from_db()
    else:
        user = link_google_account(shadow_user_id, google_id, email, name)

    # ------------------------------------------------
    # Check onboarding status
    # ------------------------------------------------
    onboarded = bool(user.phone_number and user.gender)

    return Response({
        "onboarded": onboarded,
        "user": {
            "user_id": str(user.user_id),
            "name": user.name,
            "email": user.email,
            "phone_number": user.phone_number,
            "preference_vector": user.preference_vector,
            "gender": user.gender,
            "rewards": user.rewards
        }
    })

@api_view(['POST'])
def complete_google_profile(request):

    user_id = request.data.get("user_id")
    gender = request.data.get("gender")
    phone_number = request.data.get("phone_number")
    if not user_id:
        return Response({"error": "user_id required"}, status=400)

    try:
        user = User.objects.get(user_id=user_id)
    except User.DoesNotExist:
        return Response({"error": "User not found"}, status=404)

    new_pref_vec = embed_demographics(gender)

    # existing_vec = user.preference_vector or [0.0] * 512
    # updated_vector = [
    #     (0.7 * float(e)) + (0.3 * float(n))
    #     for e, n in zip(existing_vec, new_pref_vec)
    # ]

    user.gender = gender
    user.phone_number = phone_number
    # user.preference_vector = updated_vector
    user.save()

    return Response({
        "user": {
            "user_id": str(user.user_id),
            "name": user.name,
            "email": user.email,
            "phone_number": user.phone_number,
            'preference_vector': user.preference_vector,
            "gender": user.gender,
            "rewards": user.rewards
        }
    })
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "name": {"type": "string"},
                "email": {"type": "string"},
                "phone_number": {"type": "string"},
                "password": {"type": "string"},
                "gender": {"type": "string"},
                "date_of_birth": {"type": "string"},
                "is_student": {"type": "boolean"},
                "college": {"type": "string"},
            },
            "required": ["name", "password"]
        }
    },
    responses={
    201: {
        "type": "object",
        "properties": {
            "message": {"type": "string"},
            "user": USER_RESPONSE_SCHEMA
        }
    },
    400: {
        "type": "object",
        "properties": {
            "error": {"type": "string"}
        }
    }
}
)
@api_view(['POST'])
def signup(request):
    data = request.data
    name = data.get('name')
    email = data.get('email')
    phone_number = data.get('phone_number')
    password = data.get('password')

    # Optional demographics
    date_of_birth = data.get('date_of_birth')
    gender = data.get('gender')
    # location = data.get('location')
    is_student = data.get('is_student', False)
    college = data.get('college')

    if not name or not password or (not email and not phone_number):
        return Response({'error': 'Name, password, and either email or phone number are required.'}, status=status.HTTP_400_BAD_REQUEST)

    if email and User.objects.filter(email=email).exists():
        return Response({'error': 'Email already exists.'}, status=status.HTTP_400_BAD_REQUEST)
    if phone_number and User.objects.filter(phone_number=phone_number).exists():
        return Response({'error': 'Phone number already exists.'}, status=status.HTTP_400_BAD_REQUEST)

    dob_parsed = None
    if date_of_birth:
        try:
            dob_parsed = datetime.datetime.strptime(date_of_birth, '%Y-%m-%d').date()
        except ValueError:
            return Response({'error': 'Invalid date_of_birth format. Use YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)
    
    embedding_dim = 512
    user = User.objects.create(
        name=name,
        email=email,
        phone_number=phone_number,
        password=make_password(password),
        preference_vector=embed_demographics(date_of_birth, gender,  is_student, college),
        date_of_birth=dob_parsed,
        gender=gender,
        # location=location,
        is_student=is_student,
        college=college
    )

    return Response({
        'message': 'User created successfully',
        'user': {
            'user_id': str(user.user_id),
            'name': user.name,
            'email': user.email,
            'phone_number': user.phone_number,
            'preference_vector': user.preference_vector,
            'rewards':user.rewards
        }
    }, status=status.HTTP_201_CREATED)
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "user_id": {"type": "string"},
                "name": {"type": "string"},
                "phone_number": {"type": "string"},
                "password": {"type": "string"},
                "gender": {"type": "string"},
                "date_of_birth": {"type": "string"},
            }
        }
    },
   responses={
    200: {
        "type": "object",
        "properties": {
            "message": {"type": "string"},
            "user": USER_RESPONSE_SCHEMA
        }
    },
    409: {
        "type": "object",
        "properties": {
            "error": {"type": "string"}
        }
    }
}
)
@api_view(['POST'])
@transaction.atomic
def complete_signup(request):
    data = request.data
    
    user_id = data.get('user_id')
    name = data.get('name')
    phone_number = data.get('phone_number')
    password = data.get('password')
    gender = data.get('gender')
    # is_student = data.get('is_student')
    # college = data.get('college')
    date_of_birth = data.get('date_of_birth')
    if not user_id:
        return Response({'error': 'user_id is required.'}, status=status.HTTP_400_BAD_REQUEST)
    if not isinstance(name, str) or not name.strip():
        return Response({'error': 'Name is required.'}, status=status.HTTP_400_BAD_REQUEST)
    if password and not isinstance(password, str):
        return Response({'error': 'Password must be text.'}, status=status.HTTP_400_BAD_REQUEST)
    if date_of_birth and not isinstance(date_of_birth, str):
        return Response({'error': 'Invalid date_of_birth format. Use YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)

    try:
        # Locked until commit, so that two requests cannot both find the same guest.
        user = User.objects.select_for_update().get(user_id=user_id)
    except User.DoesNotExist:
        return Response({'error': 'User not found.'}, status=status.HTTP_404_NOT_FOUND)

    # Sign-up only upgrades a guest. The app calls it only for guests (GetStarted.jsx,
    # AuthScreenProfile.jsx); refusing registered accounts stops anyone who knows a user_id
    # from replacing that account's phone and password (AUTH-FINDINGS.md A1).
    if not is_guest(user):
        return Response(
            {'error': 'This account is already registered. Please log in.'},
            status=status.HTTP_409_CONFLICT,
        )
    if phone_number and User.objects.filter(phone_number=phone_number).exclude(user_id=user.user_id).exists():
        return Response({'error': 'An account with this phone number already exists. Sign in instead.'}, status=status.HTTP_409_CONFLICT)

    # Parse date of birth
    dob_parsed = None
    if date_of_birth:
        try:
            dob_parsed = datetime.datetime.strptime(date_of_birth, '%Y-%m-%d').date()
        except ValueError:
            return Response({'error': 'Invalid date_of_birth format. Use YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)

    # Embed demographics
    new_pref_vec = embed_demographics( gender)

    # Weighted update of preference vector
    existing_vec = user.preference_vector or [0.0] * 512
    updated_vector = [(0.7 * float(e)) + (0.3 * float(n)) for e, n in zip(existing_vec, new_pref_vec)]

    # Update user fields
    user.name = name
    # The app signs up with a phone number and no email, and login matches either. An email the
    # caller sends is not stored: with another person's phone number there, it got in the way of
    # their sign-in.
    user.email = phone_number
    user.phone_number = phone_number
    user.is_shadow = False
    if password:
        user.password = make_password(password)
    user.gender = gender
    # user.is_student = is_student
    # user.college = college
    user.date_of_birth = dob_parsed
    user.preference_vector = updated_vector
    user.save()

    return Response({
        'message': 'User updated successfully',
        'user': {
            'user_id': str(user.user_id),
            'name': user.name,
            'email': user.email,
            'phone_number': user.phone_number,
            'preference_vector': user.preference_vector,
            'rewards':user.rewards
        }
    }, status=status.HTTP_200_OK)

@extend_schema(
    request=None,
    responses={
    201: {
        "type": "object",
        "properties": {
            "message": {"type": "string"},
            "user": {
                "type": "object",
                "properties": {
                    "user_id": {"type": "string"},
                    "preference_vector": {
                        "type": "array",
                        "items": {"type": "number"}
                    }
                }
            }
        }
    }
}
)
@api_view(['POST'])
def create_shadow_user(request):
    # Randomly sample one item from DB with embedding
    item = Item.objects.filter(embedding__isnull=False).order_by('?').first()
    if not item:
        return Response({'error': 'No items with embeddings found.'}, status=status.HTTP_400_BAD_REQUEST)

    # Create shadow user with preference_vector = item's embedding
    user = User.objects.create(
        name="shadow_user_" + str(uuid.uuid4())[:8],
        email=None,
        phone_number=None,
        password=make_password(uuid.uuid4().hex),  # unusable password
        preference_vector=item.embedding,
        is_shadow=True
    )

    return Response({
        'message': 'Shadow user created',
         'user': {
            'user_id': str(user.user_id),
            # 'name': user.name,
            # 'email': user.email,
            # 'phone_number': user.phone_number,
            'preference_vector': user.preference_vector
        }
    }, status=status.HTTP_201_CREATED)


# Password checks at one sign-in, each of which costs real time.
LOGIN_ACCOUNTS = 10


def accounts_for(identifier):
    """The accounts that sign in with ``identifier``: by phone number first, then by email.

    More than one can match. Accounts made before sign-up stopped storing a caller's email can
    hold another person's number there, so login takes the first whose password fits.
    """
    oldest_first = User.objects.order_by('joined_on', 'user_id')
    accounts = list(oldest_first.filter(phone_number=identifier)[:LOGIN_ACCOUNTS])
    accounts += oldest_first.filter(email=identifier).exclude(phone_number=identifier)[:LOGIN_ACCOUNTS]
    return accounts[:LOGIN_ACCOUNTS]


@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "identifier": {"type": "string"},
                "password": {"type": "string"},
            },
            "required": ["identifier", "password"]
        }
    },
    responses={
    200: {
        "type": "object",
        "properties": {
            "message": {"type": "string"},
            "user": USER_RESPONSE_SCHEMA
        }
    },
    401: {
        "type": "object",
        "properties": {
            "error": {"type": "string"}
        }
    }
}
)
@api_view(['POST'])
def login(request):
    data = request.data
    identifier = data.get('identifier')  # can be email or phone number
    password = data.get('password')
    # The guest this phone was using before sign-in; its data moves to the account.
    guest_user_id = data.get('user_id')
    if not identifier or not password:
        return Response({'error': 'Identifier and password are required.'}, status=status.HTTP_400_BAD_REQUEST)
    if not isinstance(password, str):
        return Response({'error': 'Password must be text.'}, status=status.HTTP_400_BAD_REQUEST)

    accounts = accounts_for(identifier)
    if not accounts:
        return Response({'error': 'User not found. Please signup.'}, status=status.HTTP_404_NOT_FOUND)

    user = next((account for account in accounts if check_password(password, account.password)), None)
    if user is None:
        return Response({'error': 'Invalid password.'}, status=status.HTTP_401_UNAUTHORIZED)

    if merge_guest_into(guest_user_id, user):
        user.refresh_from_db()

    return Response({
        'message': 'Login successful',
        'user': {
            'user_id': str(user.user_id),
            'name': user.name,
            'email': user.email,
            'phone_number': user.phone_number,
            'preference_vector': user.preference_vector,
            'rewards':user.rewards
        }
    }, status=status.HTTP_200_OK)
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "user_id": {"type": "string"},
                "item_ids": {
                    "type": "array",
                    "items": {"type": "string"}
                },
            }
        }
    },
   responses={
    200: {
        "type": "object",
        "properties": {
            "status": {"type": "string"},
            "count": {"type": "integer"}
        }
    }
}
)
@api_view(['POST'])
def mark_seen_bulk(request):
    user_id = request.data.get("user_id")
    item_ids = request.data.get("item_ids", [])
    if not isinstance(item_ids, list):
        return Response({"error": "item_ids must be a list"}, status=status.HTTP_400_BAD_REQUEST)
    user = User.objects.filter(user_id=user_id).first()
    if user is None:
        return Response({"error": "User not found"}, status=status.HTTP_404_NOT_FOUND)

    # Normalize IDs to strings and merge with existing seen items. Only UUIDs are kept: the
    # list is later used to filter items, where one bad entry failed every request.
    seen = set(user.seen_items or [])
    seen.update(str(parsed) for parsed in map(parse_uuid, item_ids) if parsed)

    # Keep most recent 500
    user.seen_items = list(seen)[-500:]
    user.save(update_fields=["seen_items"])

    return Response({"status": "ok", "count": len(item_ids)})

@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "user_id": {"type": "string"},
                "dwell_time": {"type": "number"},
                "clicks": {"type": "number"},
                "shadow": {"type": "boolean"},
            }
        }
    },
    responses={
    201: {
        "type": "object",
        "properties": {
            "new_reward": {"type": "integer"}
        }
    },
    500: {
        "type": "object",
        "properties": {
            "error": {"type": "string"}
        }
    }
}
)
@api_view(['POST'])
def update_rewards(request):
    user_id = request.data.get("user_id")
    avgdwell=request.data.get("dwell_time")
    avgclicks=request.data.get("clicks")
    isShadow=request.data.get("shadow")
    print(isShadow)
    rewards=0
    score=0
    if(not isShadow):
        if not (is_number(avgdwell) and is_number(avgclicks)):
            return Response({"error": "dwell_time and clicks must be numbers"}, status=status.HTTP_400_BAD_REQUEST)
        score=0.4*avgdwell+0.6*avgclicks
    print(score)
    if(score>2):
        user = User.objects.filter(user_id=user_id).first()
        if user is None:
            return Response({"error": "User not found"}, status=status.HTTP_404_NOT_FOUND)
        rewards=user.rewards+2
        user.rewards+=2
        user.save()

    return Response({"new_reward": rewards}, status=201)


def embed_demographics(gender):
    # Combine demographic info into a single string
    demo_string = f"{gender}"
    
    # Hash to create consistent representation
    hash_bytes = hashlib.sha256(demo_string.encode()).digest()
    
    # Use hash to generate a deterministic numpy array
    np.random.seed(int.from_bytes(hash_bytes[:4], 'big'))  # Seed using first 4 bytes
    embedding = np.random.rand(512).tolist()
    
    return embedding


@api_view(['POST'])
def register_fcm_token(request):
    """
    Register or update the FCM token for a user.
    Expected payload:
    {
        "user_id": "<uuid>",
        "token": "<fcm_token_string>"
    }
    """
    user_id = request.data.get("user_id")
    token = request.data.get("token")

    if not user_id or not token or not isinstance(token, str):
        return Response(
            {"error": "Both user_id and token are required"},
            status=status.HTTP_400_BAD_REQUEST
        )

    user = User.objects.filter(user_id=user_id).first()
    if not user:
        return Response(
            {"error": "User not found"},
            status=status.HTTP_404_NOT_FOUND
        )

    # update or create token
    user.fcm_token = token
    user.save(update_fields=["fcm_token", "last_active"])

    return Response(
        {"message": "FCM token saved successfully"},
        status=status.HTTP_200_OK
    )
@extend_schema(
    request={
        "application/json": {
            "type": "object",
            "properties": {
                "user_id": {"type": "string"},
            }
        }
    },
    responses={
    200: {
        "type": "object",
        "properties": {
            "message": {"type": "string"}
        }
    },
    404: {
        "type": "object",
        "properties": {
            "error": {"type": "string"}
        }
    }
}
)   
@api_view(['POST'])   # or DELETE if you prefer
def delete_account(request):
    user_id = request.data.get("user_id")

    if not user_id:
        return Response(
            {"error": "user_id is required"},
            status=status.HTTP_400_BAD_REQUEST
        )

    try:
        user = User.objects.get(user_id=user_id)
    except User.DoesNotExist:
        return Response(
            {"error": "User not found"},
            status=status.HTTP_404_NOT_FOUND
        )

    try:
        with transaction.atomic():
            # Optional: clear FCM token first
            user.fcm_token = None
            user.save(update_fields=["fcm_token"])

            # HARD DELETE (CASCADE)
            user.delete()

        return Response(
            {"message": "Account deleted successfully"},
            status=status.HTTP_200_OK
        )

    except Exception as e:
        return Response(
            {"error": "Failed to delete account"},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR
        )