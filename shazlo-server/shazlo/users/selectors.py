"""User reads: user_get_active, user_get_by_external_id, user_get_by_email, address_list,
pincode_is_serviceable."""

import re
import uuid

from django.db.models.functions import Lower

from shazlo.users.models import PINCODE_REGEX, Address, ServiceablePincode, User


def user_get_active(user_id: uuid.UUID) -> User | None:
    """A user who exists, is active and has not deleted their account."""
    return User.objects.filter(id=user_id, is_active=True, deleted_at__isnull=True).first()


def user_get_by_email(email: str) -> User | None:
    """Case-insensitive. Compares LOWER(email), which is what the unique index covers, so
    this is an index lookup (email__iexact would compare UPPER() and scan the table)."""
    return User.objects.alias(email_lower=Lower("email")).filter(email_lower=email.lower()).first()


def user_get_by_external_id(external_auth_id: str) -> User | None:
    """The user for an identity provider id (a Firebase uid). Includes users who are inactive
    or deleted, so the caller can say why a sign-in is refused. This is the lookup that runs
    for every request that misses the cache; it is served by a unique index."""
    return User.objects.filter(external_auth_id=external_auth_id).first()


def address_list(user: User) -> list[Address]:
    """The user's own addresses, default first, then newest first."""
    return list(Address.objects.filter(user=user).order_by("-is_default", "-created_at"))


def pincode_is_serviceable(pincode: str) -> bool:
    """True when we deliver to this pincode. Anything that is not a six-digit pincode is
    simply not serviceable (no error): the caller asked a yes or no question."""
    pincode = pincode.strip()
    if not re.fullmatch(PINCODE_REGEX, pincode):
        return False
    return ServiceablePincode.objects.filter(pincode=pincode, is_active=True).exists()
