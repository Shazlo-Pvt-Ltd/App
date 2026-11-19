"""Seed data and helper routes for the app's device tests (app/.maestro). Test databases only.

Everything here refuses to run unless settings.DEVICE_TEST is set, which only
backend.settings_devicetest does, and the routes exist only in backend.urls_devicetest.

The seed is what the flows expect; change both together:

- 28 feed items with 512-number unit embeddings (the recommendation model scores
  user vector + item embedding, 1024 numbers): 24 women's pieces ("Women Look 01".."24")
  and 4 men's ("Men Look 1".."4"), so the men's feed runs out after 4 swipes.
- 5 more women's pieces that the accounts below already have: "Liked Pick A/B/C" and
  "Bag Pick 1/2". The bag picks belong to the brand "Seed Brand", whose email
  (orders@seed-brand.test) gets the cash-on-delivery order email.
- Three accounts, password ACCOUNT_PASSWORD: liked@shazlo.test (likes the three Liked
  Picks), buyer@shazlo.test (both Bag Picks in the bag, no size, no address) and
  merge@shazlo.test (empty, for signing in after using the app as a guest).

Titles stay at 16 characters or fewer: the Liked and Bag screens cut longer ones.
"""
import colorsys
import hashlib
import io
import json
import re
from functools import lru_cache

import numpy as np
from django.conf import settings
from django.contrib.auth.hashers import make_password
from django.core.exceptions import PermissionDenied
from django.db import transaction
from django.http import HttpResponse, HttpResponseNotAllowed, JsonResponse
from django.views.decorators.csrf import csrf_exempt

ACCOUNT_PASSWORD = 'shazlo-device-test'
EMBEDDING_SIZE = 512

ACCOUNTS = {
    'liked': ('liked@shazlo.test', 'Liked Tester'),
    'buyer': ('buyer@shazlo.test', 'Buyer Tester'),
    'merge': ('merge@shazlo.test', 'Merge Tester'),
}
BRAND_EMAIL = 'orders@seed-brand.test'

WOMEN_STORES = ['Zara', 'Bonkers Corner', 'Souled Store', 'Bijoi']
WOMEN_CATEGORIES = ['dresses', 'tops', 'shirts', 'jeans']


def require_device_test():
    if not getattr(settings, 'DEVICE_TEST', False):
        raise PermissionDenied('Device-test seed data only runs with backend.settings_devicetest.')


def _unit_vector(rng):
    vector = rng.normal(size=EMBEDDING_SIZE)
    return (vector / np.linalg.norm(vector)).tolist()


def _image_url(title):
    slug = title.lower().replace(' ', '-')
    return f"{settings.DEVICE_TEST_PUBLIC_URL}/devicetest/images/{slug}.jpg"


def _rupees(value):
    return f"₹{value:,}"


def reset_database():
    """Delete every row the app's API owns and drop the cached feed."""
    require_device_test()
    from api.models.action_model import Action
    from api.models.address_model import Address
    from api.models.brand_model import Brand
    from api.models.cart_model import Cart
    from api.models.closets_model import Closet
    from api.models.item_variants_model import ItemVariant
    from api.models.items_model import Item
    from api.models.order_model import Order
    from api.models.user_model import User
    from api.utils import item_cache

    with transaction.atomic():
        for model in (Order, Action, Cart, Address, Closet, ItemVariant, Item, Brand, User):
            model.objects.all().delete()
    # The feed caches every item for five minutes in this process.
    item_cache.ITEM_CACHE.update({'items': None, 'timestamp': 0, 'count': 0})


def seed():
    """Reset the database and create the seed data. Returns a summary for logs."""
    require_device_test()
    from api.models.action_model import Action
    from api.models.brand_model import Brand
    from api.models.cart_model import Cart
    from api.models.items_model import Item
    from api.models.user_model import User
    from api.services.interactions import LIKE

    reset_database()
    rng = np.random.default_rng(20261119)

    def item(title, store, price, gender='', category='tops', brand=None):
        return Item.objects.create(
            title=title,
            store=store,
            price=_rupees(price),
            price_value=float(price),
            gender=gender,
            image_url=_image_url(title),
            images=None,
            product_link=f"https://example.com/devicetest/{title.lower().replace(' ', '-')}",
            product_category=category,
            embedding=_unit_vector(rng),
            brand_id=brand,
        )

    with transaction.atomic():
        brand = Brand.objects.create(
            poc_name='Seed Brand Owner',
            email=BRAND_EMAIL,
            phone='9000000000',
            password=make_password(ACCOUNT_PASSWORD),
            brand_name='Seed Brand',
        )
        for n in range(1, 25):
            item(
                f"Women Look {n:02d}",
                WOMEN_STORES[n % len(WOMEN_STORES)],
                499 + 100 * n,
                category=WOMEN_CATEGORIES[n % len(WOMEN_CATEGORIES)],
            )
        for n in range(1, 5):
            item(f"Men Look {n}", 'Souled Store', 799 + 100 * n, gender='men', category='t-shirts')
        liked_picks = [item(f"Liked Pick {letter}", 'Zara', 1490) for letter in 'ABC']
        bag_picks = [
            item('Bag Pick 1', 'Seed Brand', 1299, brand=brand),
            item('Bag Pick 2', 'Seed Brand', 899, brand=brand),
        ]

        accounts = {}
        for key, (email, name) in ACCOUNTS.items():
            accounts[key] = User.objects.create(
                name=name,
                email=email,
                password=make_password(ACCOUNT_PASSWORD),
                preference_vector=_unit_vector(rng),
                gender='Female',
                is_shadow=False,
            )
        for pick in liked_picks:
            Action.objects.create(user=accounts['liked'], item=pick, like_status=LIKE)
        Cart.objects.create(
            user=accounts['buyer'],
            items=[{'item_id': str(pick.item_id), 'quantity': 1} for pick in bag_picks],
        )

    return {
        'items': Item.objects.count(),
        'accounts': {key: email for key, (email, _) in ACCOUNTS.items()},
        'brand_email': BRAND_EMAIL,
    }


@lru_cache(maxsize=64)
def _render_image(slug):
    """A 600x800 JPEG in a colour picked from the slug, with the title written on it."""
    from PIL import Image, ImageDraw, ImageFont

    hue = int(hashlib.sha256(slug.encode()).hexdigest()[:4], 16) / 0xFFFF
    red, green, blue = (int(c * 255) for c in colorsys.hsv_to_rgb(hue, 0.35, 0.85))
    image = Image.new('RGB', (600, 800), (red, green, blue))
    draw = ImageDraw.Draw(image)
    try:
        font = ImageFont.load_default(size=56)
    except TypeError:  # Pillow without FreeType
        font = ImageFont.load_default()
    label = slug.replace('-', ' ').title()
    draw.multiline_text((40, 300), label.replace(' ', '\n', 1), fill=(20, 20, 20), font=font, spacing=12)
    buffer = io.BytesIO()
    image.save(buffer, format='JPEG', quality=80)
    return buffer.getvalue()


def image_view(request, slug):
    require_device_test()
    return HttpResponse(_render_image(slug), content_type='image/jpeg')


def getimage_view(request):
    """/v1/items/getimage on the test server: seed images are drawn here, other URLs go to the
    real proxy view.

    The real view fetches the URL server-side, and once it only accepts https URLs on the
    catalogue's image hosts it refuses the seed's http://127.0.0.1 URLs. Answering those here
    keeps the cards' pictures either way.
    """
    require_device_test()
    url = request.GET.get('url') or ''
    prefix = f"{settings.DEVICE_TEST_PUBLIC_URL}/devicetest/images/"
    if url.startswith(prefix) and url.endswith('.jpg'):
        slug = url[len(prefix):-len('.jpg')]
        if re.fullmatch(r'[a-z0-9-]+', slug):
            return HttpResponse(_render_image(slug), content_type='image/jpeg')
    from api.views.item_views import proxy_image

    return proxy_image(request)


def health_view(request):
    require_device_test()
    from api.models.items_model import Item

    return JsonResponse({'ok': True, 'items': Item.objects.count()})


@csrf_exempt
def reseed_view(request):
    """POST: put the database back to the seed state. Maestro flows call this first."""
    require_device_test()
    if request.method != 'POST':
        return HttpResponseNotAllowed(['POST'])
    summary = seed()
    print(f"devicetest: reseeded {json.dumps(summary)}", flush=True)
    return JsonResponse(summary)
