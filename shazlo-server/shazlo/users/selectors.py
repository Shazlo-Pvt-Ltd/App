"""User reads: user_get_active, user_get_by_email, user_get_by_identifier, address_list."""

import re
import uuid

from django.db.models.functions import Lower

from shazlo.users.models import Address, User


def user_get_active(user_id: uuid.UUID) -> User | None:
    """A user who exists, is active and has not deleted their account."""
    return User.objects.filter(id=user_id, is_active=True, deleted_at__isnull=True).first()


def user_get_by_email(email: str) -> User | None:
    """Case-insensitive. Compares LOWER(email), which is what the unique index covers, so
    this is an index lookup (email__iexact would compare UPPER() and scan the table)."""
    return User.objects.alias(email_lower=Lower("email")).filter(email_lower=email.lower()).first()


def user_get_by_identifier(identifier: str) -> User | None:
    """Find who is logging in: an email (contains "@") or an E.164 phone number.

    Anything else, including an empty string, finds nobody. An empty string must never
    match, because guests have an empty email.
    """
    identifier = identifier.strip()
    if "@" in identifier:
        return user_get_by_email(identifier)
    phone = re.sub(r"[ \-]", "", identifier)
    if not phone:
        return None
    return User.objects.filter(phone=phone).first()


def address_list(user: User) -> list[Address]:
    """The user's own addresses, default first, then newest first."""
    return list(Address.objects.filter(user=user).order_by("-is_default", "-created_at"))
