from django.contrib.auth.models import AbstractUser
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower
from django.utils import timezone

from shazlo.core.models import BaseModel
from shazlo.users.age import EARLIEST_BIRTH_YEAR

# E.164: a "+", then 8 to 15 digits, the first not zero. Checked in the database too.
PHONE_E164_REGEX = r"^\+[1-9][0-9]{7,14}$"
# Indian PIN code: six digits, the first not zero.
PINCODE_REGEX = r"^[1-9][0-9]{5}$"


class User(BaseModel, AbstractUser):
    """Customers and guests only. Vendors and admins are separate accounts in the
    vendor-admin service (docs/architecture.md section 6).

    A guest has no email, phone or password the user knows; signing up upgrades the
    same row (is_guest becomes False), so swipes, closets and cart carry over.
    """

    # NULL (not "") means "no phone", so the unique-when-set rule below works.
    phone = models.CharField(max_length=16, null=True, blank=True)  # noqa: DJ001
    is_guest = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True, blank=True)
    # The identity provider's id for this person (the Firebase uid). It is how every request
    # finds its user, so it has a unique index. NULL means "none yet" or "deletion finished".
    external_auth_id = models.CharField(max_length=128, null=True, blank=True)  # noqa: DJ001

    class Meta:
        constraints = [
            # Several users may have no phone (NULL); a phone that is set belongs to one user.
            models.UniqueConstraint(
                fields=["phone"],
                condition=Q(phone__isnull=False),
                name="user_phone_unique_when_set",
            ),
            models.CheckConstraint(
                condition=Q(phone__isnull=True) | Q(phone__regex=PHONE_E164_REGEX),
                name="user_phone_is_e164",
            ),
            # One Core user per provider id. Several users may have none (NULL).
            models.UniqueConstraint(
                fields=["external_auth_id"],
                condition=Q(external_auth_id__isnull=False),
                name="user_external_auth_id_unique_when_set",
            ),
            # An empty string would count as a real id and clash with the next one.
            models.CheckConstraint(
                condition=Q(external_auth_id__isnull=True) | ~Q(external_auth_id=""),
                name="user_external_auth_id_not_blank",
            ),
            # Guests have an empty email; a real email is unique ignoring case.
            models.UniqueConstraint(
                Lower("email"),
                condition=~Q(email=""),
                name="user_email_unique_ci_when_set",
            ),
        ]
        indexes = [
            # Finds old guests to clean up.
            models.Index(fields=["is_guest", "created_at"], name="user_guest_created_idx"),
        ]


class Gender(models.TextChoices):
    WOMEN = "women", "Women"
    MEN = "men", "Men"
    OTHER = "other", "Other"
    UNSPECIFIED = "unspecified", "Unspecified"


class UserProfile(models.Model):
    """One row per user. Its primary key is the user's id."""

    user = models.OneToOneField(
        User, primary_key=True, on_delete=models.CASCADE, related_name="profile"
    )
    gender = models.CharField(max_length=12, choices=Gender.choices, default=Gender.UNSPECIFIED)
    date_of_birth = models.DateField(null=True, blank=True)
    # Sign-up asks for the year only (users/age.py): enough for the minimum-age rule.
    birth_year = models.PositiveSmallIntegerField(null=True, blank=True)
    language = models.CharField(max_length=8, default="en")
    marketing_opt_in = models.BooleanField(default=False)
    rewards_balance = models.PositiveIntegerField(default=0)
    total_swipes = models.PositiveIntegerField(default=0)
    total_likes = models.PositiveIntegerField(default=0)
    # "Start swiping again": swipes with an id up to this one no longer keep a product out of
    # the feed. A swipe id, not a time, because ids only grow and two swipes can share a time.
    feed_restart_after_swipe_id = models.BigIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(birth_year__isnull=True) | Q(birth_year__gte=EARLIEST_BIRTH_YEAR),
                name="user_profile_birth_year_plausible",
            )
        ]

    def __str__(self) -> str:
        return f"profile of {self.user_id}"


class ServiceablePincode(BaseModel):
    """A pincode we deliver to. A pincode is serviceable when its row exists and is_active:
    an empty table means nothing is serviceable, so a missing load fails closed. Open or close
    an area by editing a row (Django admin); no release is needed."""

    pincode = models.CharField(max_length=6, unique=True)
    area = models.CharField(max_length=120, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(pincode__regex=PINCODE_REGEX),
                name="serviceable_pincode_is_six_digits",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.pincode} {self.area}".strip()


class Address(BaseModel):
    class Label(models.TextChoices):
        HOME = "home"
        WORK = "work"
        OTHER = "other"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="addresses")
    recipient_name = models.CharField(max_length=120)
    phone = models.CharField(max_length=16)
    line1 = models.CharField(max_length=200)
    line2 = models.CharField(max_length=200, blank=True)
    landmark = models.CharField(max_length=120, blank=True)
    city = models.CharField(max_length=80)
    state = models.CharField(max_length=80)
    pincode = models.CharField(max_length=6)
    is_default = models.BooleanField(default=False)
    # The tag on the address card (the design's "Home" and "Work").
    label = models.CharField(max_length=5, choices=Label, default=Label.OTHER)

    class Meta:
        constraints = [
            # At most one default address per user.
            models.UniqueConstraint(
                fields=["user"],
                condition=Q(is_default=True),
                name="address_one_default_per_user",
            ),
            models.CheckConstraint(
                condition=Q(pincode__regex=PINCODE_REGEX),
                name="address_pincode_is_six_digits",
            ),
            models.CheckConstraint(
                condition=Q(phone__regex=PHONE_E164_REGEX),
                name="address_phone_is_e164",
            ),
        ]
        indexes = [models.Index(fields=["user"], name="address_user_idx")]


class Device(BaseModel):
    """A phone that can receive push notifications for a user."""

    class Platform(models.TextChoices):
        ANDROID = "android", "Android"
        IOS = "ios", "iOS"
        WEB = "web", "Web"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="devices")
    platform = models.CharField(max_length=10, choices=Platform.choices)
    push_token = models.CharField(max_length=512, unique=True)
    app_version = models.CharField(max_length=32, blank=True)
    last_seen_at = models.DateTimeField(default=timezone.now)

    class Meta:
        indexes = [models.Index(fields=["user"], name="device_user_idx")]


class SocialIdentity(BaseModel):
    """A login method other than a password, for example a Google account."""

    class Provider(models.TextChoices):
        GOOGLE = "google", "Google"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="social_identities")
    provider = models.CharField(max_length=20, choices=Provider.choices)
    subject = models.CharField(max_length=255)  # the provider's stable id for the person
    email_at_link = models.EmailField(blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["provider", "subject"], name="social_identity_unique_per_provider"
            ),
        ]


class Consent(BaseModel):
    """A record that a user accepted a version of a document."""

    class Kind(models.TextChoices):
        TERMS = "terms", "Terms of service"
        PRIVACY = "privacy", "Privacy policy"
        MARKETING = "marketing", "Marketing messages"

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="consents")
    kind = models.CharField(max_length=20, choices=Kind.choices)
    version = models.CharField(max_length=32)
    accepted_at = models.DateTimeField(default=timezone.now)

    class Meta:
        indexes = [models.Index(fields=["user", "kind"], name="consent_user_kind_idx")]
