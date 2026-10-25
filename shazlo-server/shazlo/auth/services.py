"""Sessions: issue tokens, guest_start, sign_up, login, token_refresh, logout, logout_all,
delete_account. Later also google_login."""

import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from shazlo.auth.jwt import InvalidToken, issue_access_token
from shazlo.auth.models import RefreshToken
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import User
from shazlo.users.selectors import user_get_by_identifier
from shazlo.users.services import user_anonymise, user_create_guest, user_sign_up


@dataclass(frozen=True)
class TokenPair:
    access_token: str
    refresh_token: str  # the only time the raw value exists; the database keeps its hash
    access_expires_at: datetime


def hash_refresh_token(raw_token: str) -> str:
    # A plain SHA-256 is enough here: the token is 256 random bits, so unlike a password
    # it cannot be guessed, and we need to look it up by its hash.
    return hashlib.sha256(raw_token.encode()).hexdigest()


def issue_token_pair(user: User, *, family_id: uuid.UUID | None = None) -> TokenPair:
    """Create an access token and a new refresh token for `user`.

    A login starts a new family. Refreshing passes the old token's `family_id` so the
    chain stays linked and can be revoked together.
    """
    now = timezone.now()
    raw_refresh_token = secrets.token_urlsafe(32)
    RefreshToken.objects.create(
        user=user,
        token_hash=hash_refresh_token(raw_refresh_token),
        family_id=family_id or uuid.uuid4(),
        expires_at=now + settings.JWT_REFRESH_TTL,
    )
    return TokenPair(
        access_token=issue_access_token(user.id, "guest" if user.is_guest else "customer", now=now),
        refresh_token=raw_refresh_token,
        access_expires_at=now + settings.JWT_ACCESS_TTL,
    )


@transaction.atomic
def guest_start() -> tuple[User, TokenPair]:
    """Create a guest user and sign them in, so the app can browse and swipe at once.

    One transaction: if issuing the tokens fails, no orphan guest is left behind.
    """
    user = user_create_guest()
    return user, issue_token_pair(user)


@transaction.atomic
def sign_up(
    *,
    email: str,
    password: str,
    terms_version: str,
    privacy_version: str,
    phone: str | None = None,
    first_name: str = "",
    guest_id: uuid.UUID | None = None,
) -> tuple[User, TokenPair]:
    """Create a customer account (upgrading the caller's guest if `guest_id` is given)
    and sign them in.

    The guest's old refresh tokens are revoked and a new family starts: the account is
    now a different kind of session, so the old guest sessions must not outlive it.
    """
    user = user_sign_up(
        email=email,
        password=password,
        terms_version=terms_version,
        privacy_version=privacy_version,
        phone=phone,
        first_name=first_name,
        guest_id=guest_id,
    )
    RefreshToken.objects.filter(user=user, revoked_at__isnull=True).update(
        revoked_at=timezone.now()
    )
    return user, issue_token_pair(user)


def _invalid_credentials() -> ApplicationError:
    # One message and code for every failure, so the response never says which part was wrong.
    return ApplicationError(
        "Incorrect email, phone number or password", {"code": "invalid_credentials"}
    )


@transaction.atomic
def login(*, identifier: str, password: str) -> tuple[User, TokenPair]:
    """Sign in with an email or phone number and a password.

    Passwords made by the old backend (Django pbkdf2) verify unchanged, and are
    re-hashed with the current settings on the first successful login.
    """
    user = user_get_by_identifier(identifier)
    if user is None:
        # Do the same slow hashing work as a real check, so a fast "no such account"
        # answer does not reveal which emails and phones are registered.
        User().set_password(password)
        raise _invalid_credentials()

    password_ok = user.check_password(password)  # always checked, before looking at state
    if not password_ok or user.is_guest or not user.is_active or user.deleted_at is not None:
        raise _invalid_credentials()

    User.objects.filter(pk=user.pk).update(last_login=timezone.now())
    return user, issue_token_pair(user)


def _revoke_family(family_id: uuid.UUID) -> None:
    RefreshToken.objects.filter(family_id=family_id, revoked_at__isnull=True).update(
        revoked_at=timezone.now()
    )


def token_refresh(raw_refresh_token: str) -> tuple[User, TokenPair]:
    """Swap a refresh token for a new access token and a new refresh token.

    Every refresh token works once. If a token that was already used shows up again, either
    the app or a thief holds a copy, and we cannot tell which: the whole family is revoked
    and the person must log in again.

    Every failure says "invalid", never "expired": the app reacts to "expired" by
    refreshing, and a refresh token that has failed must send the person to log in.
    """
    with transaction.atomic():
        token = (
            RefreshToken.objects.select_for_update()  # two refreshes of one token take turns
            .select_related("user")
            .filter(token_hash=hash_refresh_token(raw_refresh_token))
            .first()
        )
        if token is None or token.revoked_at is not None or token.expires_at <= timezone.now():
            raise InvalidToken("invalid")
        user = token.user
        if not user.is_active or user.deleted_at is not None:
            raise InvalidToken("invalid")

        if token.used_at is None:
            token.used_at = timezone.now()
            token.save(update_fields=["used_at", "updated_at"])
            return user, issue_token_pair(user, family_id=token.family_id)

        _revoke_family(token.family_id)

    # Raised after the block so the revocation above is committed, not rolled back.
    raise InvalidToken("invalid")


def logout(raw_refresh_token: str) -> None:
    """End this device's session. Unknown or already-ended tokens are ignored, so the
    response never reveals whether a token was real."""
    token = RefreshToken.objects.filter(token_hash=hash_refresh_token(raw_refresh_token)).first()
    if token is not None:
        _revoke_family(token.family_id)


def logout_all(user: User) -> None:
    """End every session of this user, on all devices."""
    RefreshToken.objects.filter(user=user, revoked_at__isnull=True).update(
        revoked_at=timezone.now()
    )


@transaction.atomic
def delete_account(user: User) -> None:
    """Anonymise the user and end all their sessions."""
    user_anonymise(user)
    logout_all(user)
