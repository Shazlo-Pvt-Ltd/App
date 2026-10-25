"""User writes: user_create_guest, user_sign_up, user_anonymise; later user_update."""

import re
import uuid

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import PHONE_E164_REGEX, Consent, Gender, User, UserProfile
from shazlo.users.selectors import user_get_by_email

EMAIL_MAX_LENGTH = 254


@transaction.atomic
def user_create_guest() -> User:
    """Create an anonymous guest: no email, no phone, and a password nobody can use.

    Signing up later upgrades this same row, so the guest's swipes carry over.
    """
    user_id = uuid.uuid4()
    user = User(
        id=user_id,
        username=f"guest-{user_id.hex}",  # AbstractUser needs a unique username
        is_guest=True,
    )
    user.set_unusable_password()
    user.save()
    UserProfile.objects.create(user=user)
    return user


def _clean_email(email: str) -> str:
    # Stored lowercase; the database also enforces uniqueness ignoring case.
    cleaned = email.strip().lower()
    try:
        validate_email(cleaned)
    except ValidationError:
        raise ApplicationError("Enter a valid email address", {"code": "invalid_email"}) from None
    if len(cleaned) > EMAIL_MAX_LENGTH:
        raise ApplicationError("Enter a valid email address", {"code": "invalid_email"})
    return cleaned


def _clean_phone(phone: str | None) -> str | None:
    """None or blank means "no phone". Otherwise it must be E.164, like +919876543210."""
    if phone is None or not phone.strip():
        return None
    cleaned = re.sub(r"[ \-]", "", phone.strip())
    if not re.fullmatch(PHONE_E164_REGEX, cleaned):
        raise ApplicationError(
            "Enter the phone number with country code, like +919876543210",
            {"code": "invalid_phone"},
        )
    return cleaned


def _check_password(password: str, user: User) -> None:
    try:
        validate_password(password, user)
    except ValidationError as error:
        raise ApplicationError(
            "That password is too weak",
            {"code": "weak_password", "messages": list(error.messages)},
        ) from None


def _check_not_taken(user: User) -> None:
    existing = user_get_by_email(user.email)
    if existing is not None and existing.id != user.id:
        raise ApplicationError("An account with this email already exists", {"code": "email_taken"})
    if user.phone and User.objects.filter(phone=user.phone).exclude(id=user.id).exists():
        raise ApplicationError(
            "An account with this phone number already exists", {"code": "phone_taken"}
        )


@transaction.atomic
def user_sign_up(
    *,
    email: str,
    password: str,
    terms_version: str,
    privacy_version: str,
    phone: str | None = None,
    first_name: str = "",
    guest_id: uuid.UUID | None = None,
) -> User:
    """Create a customer account.

    With `guest_id`, that guest becomes the customer: same row, same id, so their swipes
    and cart carry over. `guest_id` must come from the caller's verified token, never from
    a request field, or anyone could take over someone else's guest.
    """
    email = _clean_email(email)
    phone = _clean_phone(phone)

    if guest_id is None:
        user = User(id=(new_id := uuid.uuid4()), username=f"user-{new_id.hex}")
    else:
        found = (
            User.objects.select_for_update()  # two signups for one guest cannot both win
            .filter(id=guest_id, is_guest=True, is_active=True, deleted_at__isnull=True)
            .first()
        )
        if found is None:
            raise ApplicationError("Guest session not found", {"code": "guest_not_found"})
        user = found

    user.email = email
    user.phone = phone
    user.first_name = first_name.strip()[:150]
    user.is_guest = False
    _check_password(password, user)  # after the fields are set, so "too similar" can be checked
    _check_not_taken(user)
    user.set_password(password)
    try:
        with transaction.atomic():  # a savepoint, so a clash does not abort the outer transaction
            user.save()
    except IntegrityError:
        # Someone took the email or phone between our check and the save.
        raise ApplicationError(
            "An account with these details already exists", {"code": "account_exists"}
        ) from None

    if guest_id is None:
        UserProfile.objects.create(user=user)
    Consent.objects.bulk_create(
        [
            Consent(user=user, kind=Consent.Kind.TERMS, version=terms_version),
            Consent(user=user, kind=Consent.Kind.PRIVACY, version=privacy_version),
        ]
    )
    return user


@transaction.atomic
def user_anonymise(user: User) -> None:
    """Account deletion: remove everything that identifies the person, keep the row.

    The row stays (inactive, with no personal data) because orders and swipes refer to it.
    Consent records are kept as proof of what was accepted and when. Safe to call twice.
    """
    user.username = f"deleted-{user.id.hex}"
    user.email = ""
    user.phone = None
    user.first_name = ""
    user.last_name = ""
    user.set_unusable_password()
    user.is_active = False
    user.deleted_at = user.deleted_at or timezone.now()
    user.save()

    user.addresses.all().delete()
    user.devices.all().delete()
    user.social_identities.all().delete()
    UserProfile.objects.filter(user=user).update(
        gender=Gender.UNSPECIFIED, date_of_birth=None, marketing_opt_in=False
    )
