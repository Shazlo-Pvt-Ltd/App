"""User writes: user_create_guest, user_get_or_create_guest, user_complete_sign_up,
user_anonymise, address_save, address_delete, device_register, device_unregister,
serviceable_pincodes_load."""

import re
import uuid
from dataclasses import dataclass

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.users.age import MINIMUM_AGE_YEARS, birth_year_is_plausible, old_enough
from shazlo.users.models import (
    PHONE_E164_REGEX,
    PINCODE_REGEX,
    Address,
    Consent,
    Device,
    Gender,
    ServiceablePincode,
    User,
    UserProfile,
)
from shazlo.users.selectors import user_get_by_email, user_get_by_external_id

MAX_ADDRESSES_PER_USER = 10
MAX_DEVICES_PER_USER = 10
MAX_CONSENT_VERSION_LENGTH = 32  # the column size


@transaction.atomic
def user_create_guest(*, external_auth_id: str | None = None) -> User:
    """Create a guest: no email, no phone, and a password nobody can use. Signing up later
    upgrades this same row, so the guest's swipes, cart and closets carry over."""
    user_id = uuid.uuid4()
    user = User(
        id=user_id,
        username=f"guest-{user_id.hex}",  # AbstractUser needs a unique username
        is_guest=True,
        external_auth_id=external_auth_id,
    )
    user.set_unusable_password()
    user.save()
    UserProfile.objects.create(user=user)
    return user


def user_get_or_create_guest(external_auth_id: str) -> User:
    """The user for this provider id, creating a guest the first time it is seen.

    Safe when two requests arrive together: the unique index lets only one insert win, and
    the loser reads the winner's row instead of failing."""
    existing = user_get_by_external_id(external_auth_id)
    if existing is not None:
        return existing
    try:
        return user_create_guest(external_auth_id=external_auth_id)
    except IntegrityError:
        existing = user_get_by_external_id(external_auth_id)
        if existing is None:
            raise
        return existing


def _check_not_taken(user: User) -> None:
    if user.email:
        existing = user_get_by_email(user.email)
        if existing is not None and existing.id != user.id:
            raise ApplicationError(
                "An account with this email already exists", {"code": "email_taken"}
            )
    if user.phone and User.objects.filter(phone=user.phone).exclude(id=user.id).exists():
        raise ApplicationError(
            "An account with this phone number already exists", {"code": "phone_taken"}
        )


def _check_consent(terms: str, privacy: str) -> None:
    for version in (terms, privacy):
        if not version or len(version) > MAX_CONSENT_VERSION_LENGTH:
            raise ApplicationError(
                "Accept the terms and the privacy policy to continue",
                {"code": "consent_required"},
            )
    # Consent counts only for the text the person was shown, which is the current text.
    if (terms, privacy) != (settings.LEGAL_TERMS_VERSION, settings.LEGAL_PRIVACY_VERSION):
        raise ApplicationError(
            "The terms or privacy policy have changed; read them again to continue",
            {"code": "consent_outdated"},
        )


def _check_birth_year(birth_year: int | None) -> int:
    current_year = timezone.localdate().year
    if birth_year is None or not birth_year_is_plausible(birth_year, current_year):
        raise ApplicationError(
            "Invalid year of birth",
            {"code": "validation_error", "fields": {"birthYear": "Enter the year you were born"}},
        )
    if not old_enough(birth_year, current_year):
        raise ApplicationError(
            f"You must be at least {MINIMUM_AGE_YEARS} to use Shazlo",
            {"code": "age_below_minimum"},
        )
    return birth_year


@transaction.atomic
def user_complete_sign_up(
    user_id: uuid.UUID,
    *,
    phone: str | None,
    email: str | None,
    first_name: str,
    gender: Gender,
    birth_year: int | None,
    terms_version: str,
    privacy_version: str,
) -> User:
    """Turn a guest into a customer.

    `phone` and `email` must already be verified by the identity provider; they come from
    the verified token, never from a request field. The same row, so the guest's data stays.
    """
    terms, privacy = terms_version.strip(), privacy_version.strip()
    _check_consent(terms, privacy)
    year_of_birth = _check_birth_year(birth_year)
    if phone is not None and not re.fullmatch(PHONE_E164_REGEX, phone):
        raise ApplicationError("Invalid phone number", {"code": "invalid_phone"})

    user = (
        User.objects.select_for_update()  # two sign-ups for one guest take turns
        .filter(id=user_id, is_active=True, deleted_at__isnull=True)
        .first()
    )
    if user is None:
        raise _not_found()
    if not user.is_guest:
        raise ApplicationError("You are already signed up", {"code": "already_signed_up"})

    user.phone = phone
    user.email = (email or "").strip().lower()
    user.first_name = first_name.strip()[:150]
    user.is_guest = False
    _check_not_taken(user)
    try:
        with transaction.atomic():  # a savepoint, so a clash does not abort the outer one
            user.save()
    except IntegrityError:
        # Someone took the email or phone between our check and the save.
        raise ApplicationError(
            "An account with these details already exists", {"code": "account_exists"}
        ) from None
    UserProfile.objects.update_or_create(
        user=user, defaults={"gender": gender, "birth_year": year_of_birth}
    )
    Consent.objects.bulk_create(
        [
            Consent(user=user, kind=Consent.Kind.TERMS, version=terms),
            Consent(user=user, kind=Consent.Kind.PRIVACY, version=privacy),
        ]
    )
    return user


@transaction.atomic
def user_anonymise(user: User) -> None:
    """Account deletion: remove everything that identifies the person, keep the row.

    The row stays (inactive, with no personal data) because orders refer to it. What lives in the
    apps above this one goes in their sweeps (orders.erasure, feed.tasks, closets, reviews).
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
        gender=Gender.UNSPECIFIED, date_of_birth=None, birth_year=None, marketing_opt_in=False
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
    label: Address.Label | None = None,
) -> Address:
    """Create an address (no `address_id`) or edit one of the user's own.

    `is_default=None` means "leave it as it is"; the very first address becomes the
    default on its own. Making one the default clears the flag on the others. `label=None`
    likewise keeps the label (a new address is "other").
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
    if label is not None:
        address.label = label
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


def serviceable_pincodes_load(rows: list[tuple[str, str]]) -> tuple[int, int]:
    """Make every (pincode, area) in rows serviceable. Returns (created, reopened).

    Safe to run repeatedly. It only adds or reopens: pincodes in rows become serviceable
    (even if someone had closed them), pincodes not in rows are never touched, and nothing
    here closes or deletes a row. A bad pincode stops the whole load before anything is
    written."""
    cleaned: dict[str, str] = {}
    for pincode, area in rows:
        pincode = pincode.strip()
        if not re.fullmatch(PINCODE_REGEX, pincode):
            raise ApplicationError(
                "pincode must be six digits",
                {"code": "validation_error", "fields": {"pincode": pincode}},
            )
        cleaned[pincode] = area.strip()[:120]
    created = reopened = 0
    with transaction.atomic():
        existing = {p.pincode: p for p in ServiceablePincode.objects.filter(pincode__in=cleaned)}
        for pincode, area in cleaned.items():
            row = existing.get(pincode)
            if row is None:
                ServiceablePincode.objects.create(pincode=pincode, area=area)
                created += 1
            elif not row.is_active:
                row.is_active = True
                row.save(update_fields=["is_active", "updated_at"])
                reopened += 1
    return created, reopened
