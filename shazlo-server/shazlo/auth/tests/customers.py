"""Customers, guests and error codes for tests that need a signed-in person (closets, cart)."""

from typing import Any

from shazlo.auth.tests.firebase_support import FirebaseKit, new_uid
from shazlo.users.models import User
from shazlo.users.tests.factories import UserFactory


def make_customer(firebase: FirebaseKit, first_name: str = "Asha") -> tuple[User, str]:
    """A signed-up customer and a valid token for them. Each call is a different person."""
    uid = new_uid()
    user = UserFactory.create(external_auth_id=uid, is_guest=False, first_name=first_name)
    return user, firebase.phone_token(uid=uid)


def make_guest(firebase: FirebaseKit) -> tuple[User, str]:
    uid = new_uid()
    user = UserFactory.create(external_auth_id=uid, is_guest=True, email="")
    return user, firebase.token(uid=uid)


def code_of(body: dict[str, Any]) -> str | None:
    errors = body.get("errors")
    return str(errors[0]["extensions"]["code"]) if errors else None
