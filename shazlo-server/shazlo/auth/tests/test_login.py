import base64
import hashlib
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from django.contrib.auth.hashers import PBKDF2PasswordHasher
from django.contrib.auth.models import AbstractBaseUser
from django.test import override_settings
from django.utils import timezone

from shazlo.auth.jwt import decode_access_token
from shazlo.auth.models import RefreshToken
from shazlo.auth.services import guest_start, login
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import User
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db

PASSWORD = "S3cure-pass-phrase"


def make_customer(**fields: Any) -> User:
    fields.setdefault("email", "asha@example.com")
    return UserFactory.create(is_guest=False, password=PASSWORD, **fields)


def refused(**kwargs: Any) -> ApplicationError:
    with pytest.raises(ApplicationError) as error:
        login(**kwargs)
    return error.value


def test_login_by_email_returns_a_customer_token_for_that_user() -> None:
    user = make_customer()
    _, tokens = login(identifier="asha@example.com", password=PASSWORD)
    claims = decode_access_token(tokens.access_token)
    assert (claims.user_id, claims.role) == (user.id, "customer")


def test_email_login_ignores_case_and_surrounding_spaces() -> None:
    user = make_customer()
    logged_in, _ = login(identifier="  ASHA@Example.COM ", password=PASSWORD)
    assert logged_in.id == user.id


def test_login_by_phone_works_with_spaces_and_dashes() -> None:
    user = make_customer(phone="+919876543210")
    logged_in, _ = login(identifier="+91 98765-43210", password=PASSWORD)
    assert logged_in.id == user.id


def test_a_wrong_password_is_refused() -> None:
    make_customer()
    assert refused(identifier="asha@example.com", password="not-it").extra["code"] == (
        "invalid_credentials"
    )


def test_an_unknown_account_gets_exactly_the_same_answer_as_a_wrong_password() -> None:
    make_customer()
    wrong_password = refused(identifier="asha@example.com", password="not-it")
    unknown_email = refused(identifier="nobody@example.com", password=PASSWORD)
    unknown_phone = refused(identifier="+919000000000", password=PASSWORD)
    assert wrong_password.message == unknown_email.message == unknown_phone.message
    assert wrong_password.extra == unknown_email.extra == unknown_phone.extra


def test_an_unknown_account_still_pays_for_a_password_hash(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []
    monkeypatch.setattr(AbstractBaseUser, "set_password", lambda self, raw: calls.append(raw))
    refused(identifier="nobody@example.com", password="whatever")
    assert calls == ["whatever"]


@pytest.mark.parametrize("identifier", ["", "   ", "+", "@"])
def test_an_empty_identifier_never_matches_anyone_even_with_guests_around(
    identifier: str,
) -> None:
    guest_start()
    assert refused(identifier=identifier, password="").extra["code"] == "invalid_credentials"
    assert refused(identifier=identifier, password="x").extra["code"] == "invalid_credentials"


def test_a_guest_cannot_log_in() -> None:
    guest, _ = guest_start()
    User.objects.filter(pk=guest.pk).update(email="guest@example.com")  # even with an email set
    assert refused(identifier="guest@example.com", password="").extra["code"] == (
        "invalid_credentials"
    )


def test_a_deactivated_account_cannot_log_in_even_with_the_right_password() -> None:
    make_customer(is_active=False)
    assert refused(identifier="asha@example.com", password=PASSWORD).extra["code"] == (
        "invalid_credentials"
    )


def test_a_deleted_account_cannot_log_in_even_with_the_right_password() -> None:
    make_customer(deleted_at=timezone.now())
    assert refused(identifier="asha@example.com", password=PASSWORD).extra["code"] == (
        "invalid_credentials"
    )


def test_a_failed_login_issues_no_token() -> None:
    make_customer()
    refused(identifier="asha@example.com", password="not-it")
    assert RefreshToken.objects.count() == 0


def test_login_records_the_last_login_time() -> None:
    user = make_customer()
    assert user.last_login is None
    login(identifier="asha@example.com", password=PASSWORD)
    user.refresh_from_db()
    assert user.last_login is not None
    assert timezone.now() - user.last_login < timedelta(seconds=30)


def test_each_login_starts_a_new_family_and_keeps_other_devices_signed_in() -> None:
    make_customer()
    _, first = login(identifier="asha@example.com", password=PASSWORD)
    _, second = login(identifier="asha@example.com", password=PASSWORD)
    tokens = RefreshToken.objects.all()
    assert tokens.count() == 2
    assert len({token.family_id for token in tokens}) == 2
    assert all(token.revoked_at is None for token in tokens)
    assert first.refresh_token != second.refresh_token


# --- passwords made by the old backend -----------------------------------------------

LEGACY_PASSWORD = "legacy-pass-1"
LEGACY_SALT = "oldSaLT9z8y7"
LEGACY_ITERATIONS = 260000  # what Django used when the old backend hashed its passwords


def legacy_hash(password: str) -> str:
    """Build the hash the way Django's `make_password` does, without calling Django, so
    this proves the stored format is compatible rather than just round-tripping."""
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), LEGACY_SALT.encode(), LEGACY_ITERATIONS
    )
    encoded = base64.b64encode(digest).decode().strip()
    return f"pbkdf2_sha256${LEGACY_ITERATIONS}${LEGACY_SALT}${encoded}"


@pytest.fixture
def real_hashers() -> Iterator[None]:
    # The test settings use a fast fake hasher; production uses PBKDF2.
    with override_settings(PASSWORD_HASHERS=["django.contrib.auth.hashers.PBKDF2PasswordHasher"]):
        yield


@pytest.mark.usefixtures("real_hashers")
def test_an_old_backend_password_hash_still_logs_in() -> None:
    user = make_customer()
    User.objects.filter(pk=user.pk).update(password=legacy_hash(LEGACY_PASSWORD))
    logged_in, _ = login(identifier="asha@example.com", password=LEGACY_PASSWORD)
    assert logged_in.id == user.id


@pytest.mark.usefixtures("real_hashers")
def test_a_wrong_password_against_an_old_hash_is_refused() -> None:
    user = make_customer()
    User.objects.filter(pk=user.pk).update(password=legacy_hash(LEGACY_PASSWORD))
    assert refused(identifier="asha@example.com", password="nope").extra["code"] == (
        "invalid_credentials"
    )


@pytest.mark.usefixtures("real_hashers")
def test_an_old_hash_is_upgraded_to_the_current_strength_on_login() -> None:
    user = make_customer()
    User.objects.filter(pk=user.pk).update(password=legacy_hash(LEGACY_PASSWORD))
    login(identifier="asha@example.com", password=LEGACY_PASSWORD)
    user.refresh_from_db()
    assert user.password.startswith(f"pbkdf2_sha256${PBKDF2PasswordHasher.iterations}$")
    # and the same password still works afterwards
    login(identifier="asha@example.com", password=LEGACY_PASSWORD)
