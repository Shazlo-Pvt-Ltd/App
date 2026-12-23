import json

from django.contrib.auth.hashers import make_password
from django.test import TestCase

from api.models.items_model import Item
from api.models.user_model import User
from api.utils import item_cache


class ApiTestCase(TestCase):
    def setUp(self):
        # The feed caches every item for 5 minutes in a module global.
        item_cache.ITEM_CACHE.update({"items": None, "timestamp": 0, "count": 0})

    def post(self, path, body):
        return self.client.post(path, data=json.dumps(body), content_type="application/json")


def make_item(title="Linen shirt", store="Bonkers Corner", price_value=1299.0, embedding=None, **extra):
    return Item.objects.create(
        title=title,
        store=store,
        price=f"₹{price_value:,.0f}" if price_value is not None else "",
        price_value=price_value,
        image_url="https://example.com/a.jpg",
        product_link="https://example.com/p",
        embedding=embedding if embedding is not None else [1.0, 0.0, 0.0],
        **extra,
    )


def make_guest():
    return User.objects.create(
        name="shadow_user_abc12345",
        password=make_password("unused"),
        preference_vector=[1.0, 0.0, 0.0],
        is_shadow=True,
    )


def make_account(phone="9876543210", password="correct-horse", name="Riya"):
    return User.objects.create(
        name=name,
        email=phone,
        phone_number=phone,
        password=make_password(password),
        preference_vector=[0.0, 1.0, 0.0],
        # Signup used to leave this True on real accounts.
        is_shadow=True,
    )
