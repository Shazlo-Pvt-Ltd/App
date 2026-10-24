from typing import Any

import pytest

from shazlo.auth.jwt import decode_access_token
from shazlo.auth.models import RefreshToken
from shazlo.auth.services import guest_start, hash_refresh_token, sign_up
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import User
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db

PASSWORD = "S3cure-pass-phrase"


def register(**overrides: Any) -> Any:
    fields: dict[str, Any] = {
        "email": "asha@example.com",
        "password": PASSWORD,
        "terms_version": "2026-10",
        "privacy_version": "2026-10",
    }
    return sign_up(**{**fields, **overrides})


def test_signing_up_without_a_guest_returns_a_customer_token() -> None:
    user, tokens = register()
    claims = decode_access_token(tokens.access_token)
    assert (claims.user_id, claims.role) == (user.id, "customer")


def test_an_upgraded_guest_gets_a_customer_token_for_the_same_id() -> None:
    guest, guest_tokens = guest_start()
    assert decode_access_token(guest_tokens.access_token).role == "guest"
    user, tokens = register(guest_id=guest.id)
    claims = decode_access_token(tokens.access_token)
    assert user.id == guest.id
    assert (claims.user_id, claims.role) == (guest.id, "customer")


def test_the_guests_old_refresh_tokens_are_revoked_on_upgrade() -> None:
    guest, guest_tokens = guest_start()
    _, tokens = register(guest_id=guest.id)
    old = RefreshToken.objects.get(token_hash=hash_refresh_token(guest_tokens.refresh_token))
    assert old.revoked_at is not None


def test_the_new_refresh_token_is_live_and_in_a_new_family() -> None:
    guest, guest_tokens = guest_start()
    _, tokens = register(guest_id=guest.id)
    old = RefreshToken.objects.get(token_hash=hash_refresh_token(guest_tokens.refresh_token))
    new = RefreshToken.objects.get(token_hash=hash_refresh_token(tokens.refresh_token))
    assert new.revoked_at is None
    assert new.family_id != old.family_id


def test_a_failed_signup_keeps_the_guests_session_alive_and_issues_nothing() -> None:
    UserFactory.create(email="asha@example.com")
    guest, guest_tokens = guest_start()
    tokens_before = RefreshToken.objects.count()
    with pytest.raises(ApplicationError):
        register(guest_id=guest.id)
    assert RefreshToken.objects.count() == tokens_before
    stored = RefreshToken.objects.get(token_hash=hash_refresh_token(guest_tokens.refresh_token))
    assert stored.revoked_at is None
    assert User.objects.get(id=guest.id).is_guest is True


def test_another_users_tokens_are_not_revoked() -> None:
    other, other_tokens = guest_start()
    guest, _ = guest_start()
    register(guest_id=guest.id)
    stored = RefreshToken.objects.get(token_hash=hash_refresh_token(other_tokens.refresh_token))
    assert stored.revoked_at is None
    assert User.objects.get(id=other.id).is_guest is True
