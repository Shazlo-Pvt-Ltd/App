import json
import uuid

from django.contrib.auth.hashers import make_password

from api.models.user_model import User


def make_guest():
    """A guest as /v1/auth/shadow creates it: no email, phone or Google id."""
    return User.objects.create(
        name="shadow_user_" + uuid.uuid4().hex[:8],
        email=None,
        phone_number=None,
        password=make_password(uuid.uuid4().hex),
        preference_vector=[0.0] * 512,
        is_shadow=True,
    )


def make_registered(password="owner-pass-123", **fields):
    """A registered account. By default it looks like an app sign-up (email == phone)."""
    if not fields:
        phone = "9" + str(uuid.uuid4().int)[:9]
        fields = {"email": phone, "phone_number": phone}
    fields.setdefault("name", "Owner")
    return User.objects.create(password=make_password(password), preference_vector=[0.0] * 512, **fields)


def post_json(client, path, body):
    return client.post(path, data=json.dumps(body), content_type="application/json")
