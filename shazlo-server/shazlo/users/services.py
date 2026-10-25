"""User writes: user_create_guest, user_sign_up, user_anonymise, address_save,
address_delete, device_register, device_unregister; later user_update."""

import re
import uuid
from dataclasses import dataclass

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import (
    PHONE_E164_REGEX,
    PINCODE_REGEX,
    Address,
    Consent,
    Device,
    Gender,
    User,
    UserProfile,
)
from shazlo.users.selectors import user_get_by_email

EMAIL_MAX_LENGTH = 254
MAX_ADDRESSES_PER_USER = 10
MAX_DEVICES_PER_USER = 10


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


# --- addresses ------------------------------------------------------------------------


@dataclass(frozen=True)
class AddressData:
    recipient_name: str
    phone: str
    line1: str
    city: str
    state: str
    pincode: str
    line2: str = ""
    landmark: str = ""


def _not_found() -> ApplicationError:
    # The same answer for an id that does not exist and one that belongs to someone else.
    return ApplicationError("Not found", {"code": "not_found"})


def _clean_address(data: AddressData) -> dict[str, str]:
    """Trim and check every field, and report all the problems at once so the form can
    mark each field."""
    fields = {
        "recipient_name": (data.recipient_name.strip(), 120, True),
        "line1": (data.line1.strip(), 200, True),
        "line2": (data.line2.strip(), 200, False),
        "landmark": (data.landmark.strip(), 120, False),
        "city": (data.city.strip(), 80, True),
        "state": (data.state.strip(), 80, True),
    }
    cleaned: dict[str, str] = {}
    problems: dict[str, str] = {}
    for name, (value, max_length, required) in fields.items():
        if required and not value:
            problems[name] = "This field is required"
        elif len(value) > max_length:
            problems[name] = f"Use at most {max_length} characters"
        cleaned[name] = value

    cleaned["pincode"] = data.pincode.strip()
    if not re.fullmatch(PINCODE_REGEX, cleaned["pincode"]):
        problems["pincode"] = "Enter a 6 digit pincode"

    cleaned["phone"] = re.sub(r"[ \-]", "", data.phone.strip())
    if not re.fullmatch(PHONE_E164_REGEX, cleaned["phone"]):
        problems["phone"] = "Enter the phone number with country code, like +919876543210"

    if problems:
        raise ApplicationError("Invalid address", {"code": "validation_error", "fields": problems})
    return cleaned


@transaction.atomic
def address_save(
    user: User,
    data: AddressData,
    *,
    address_id: uuid.UUID | None = None,
    is_default: bool | None = None,
) -> Address:
    """Create an address (no `address_id`) or edit one of the user's own.

    `is_default=None` means "leave it as it is"; the very first address becomes the
    default on its own. Making one the default clears the flag on the others.
    """
    fields = _clean_address(data)
    # Lock the user's row so two requests for the same user take turns. Without it, two
    # first addresses could both become the default, or the limit below could be skipped.
    User.objects.select_for_update().get(pk=user.pk)

    make_default: bool | None
    if address_id is None:
        existing = Address.objects.filter(user=user).count()
        if existing >= MAX_ADDRESSES_PER_USER:
            raise ApplicationError(
                "You have too many saved addresses", {"code": "address_limit_reached"}
            )
        address = Address(user=user, **fields)
        make_default = is_default if is_default is not None else existing == 0
    else:
        found = Address.objects.filter(id=address_id, user=user).first()
        if found is None:
            raise _not_found()
        address = found
        for name, value in fields.items():
            setattr(address, name, value)
        make_default = is_default

    if make_default:
        # Clear the old default first: the database allows only one per user.
        Address.objects.filter(user=user, is_default=True).exclude(pk=address.pk).update(
            is_default=False
        )
        address.is_default = True
    elif make_default is False:
        address.is_default = False
    address.save()
    return address


@transaction.atomic
def address_delete(user: User, address_id: uuid.UUID) -> None:
    """Delete one of the user's own addresses. If it was the default, the newest remaining
    address becomes the default, so checkout always has one to preselect."""
    User.objects.select_for_update().get(pk=user.pk)
    address = Address.objects.filter(id=address_id, user=user).first()
    if address is None:
        raise _not_found()
    was_default = address.is_default
    address.delete()
    if was_default:
        newest = Address.objects.filter(user=user).order_by("-created_at").first()
        if newest is not None:
            newest.is_default = True
            newest.save(update_fields=["is_default", "updated_at"])


# --- devices --------------------------------------------------------------------------


@transaction.atomic
def device_register(
    user: User, *, push_token: str, platform: Device.Platform, app_version: str = ""
) -> Device:
    """Remember a phone's push token for this user.

    A push token belongs to one phone, so if it is already registered (for example the
    previous owner of the phone logged out) it moves to this user. Each user keeps their
    10 most recently seen devices.
    """
    token = push_token.strip()
    if not token or len(token) > 512:
        raise ApplicationError(
            "Invalid push token",
            {"code": "validation_error", "fields": {"push_token": "Enter a valid push token"}},
        )
    device, _ = Device.objects.update_or_create(
        push_token=token,
        defaults={
            "user": user,
            "platform": platform,
            "app_version": app_version.strip()[:32],
            "last_seen_at": timezone.now(),
        },
    )
    stale = Device.objects.filter(user=user).order_by("-last_seen_at")[MAX_DEVICES_PER_USER:]
    Device.objects.filter(pk__in=[old.pk for old in stale]).delete()
    return device


def device_unregister(user: User, push_token: str) -> None:
    """Stop sending pushes to this phone for this user (used when logging out). Someone
    else's token, or an unknown one, is ignored."""
    Device.objects.filter(user=user, push_token=push_token.strip()).delete()
