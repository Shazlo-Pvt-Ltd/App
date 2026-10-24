import uuid
from typing import Any

import pytest
from django.utils import timezone

from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import Consent, User, UserProfile
from shazlo.users.services import user_create_guest, user_sign_up
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db

PASSWORD = "S3cure-pass-phrase"


def sign_up(**overrides: Any) -> User:
    fields: dict[str, Any] = {
        "email": "asha@example.com",
        "password": PASSWORD,
        "terms_version": "2026-10",
        "privacy_version": "2026-10",
    }
    return user_sign_up(**{**fields, **overrides})


def code_of(error: pytest.ExceptionInfo[ApplicationError]) -> str:
    return str(error.value.extra["code"])


# --- a brand new account -------------------------------------------------------------


def test_a_new_account_is_a_customer_who_can_log_in_with_the_password() -> None:
    user = sign_up()
    assert user.is_guest is False
    assert user.check_password(PASSWORD)
    assert User.objects.count() == 1


def test_a_new_account_gets_a_profile_and_both_consents() -> None:
    user = sign_up(terms_version="t1", privacy_version="p1")
    assert UserProfile.objects.filter(user=user).exists()
    consents = {c.kind: c.version for c in Consent.objects.filter(user=user)}
    assert consents == {"terms": "t1", "privacy": "p1"}


def test_the_email_is_trimmed_and_lowercased() -> None:
    assert sign_up(email="  Asha@Example.COM ").email == "asha@example.com"


def test_the_first_name_is_saved_and_trimmed() -> None:
    assert sign_up(first_name="  Asha ").first_name == "Asha"


def test_a_phone_with_spaces_and_dashes_is_cleaned_to_e164() -> None:
    assert sign_up(phone="+91 98765-43210").phone == "+919876543210"


def test_a_blank_phone_means_no_phone() -> None:
    assert sign_up(phone="  ").phone is None
    assert sign_up(email="b@example.com", phone=None).phone is None


# --- upgrading a guest ----------------------------------------------------------------


def test_signing_up_upgrades_the_same_guest_row() -> None:
    guest = user_create_guest()
    user = sign_up(guest_id=guest.id)
    assert user.id == guest.id
    assert user.username == guest.username
    assert user.is_guest is False
    assert user.check_password(PASSWORD)
    assert User.objects.count() == 1
    assert UserProfile.objects.filter(user=user).count() == 1  # not duplicated


def test_only_the_named_guest_is_upgraded() -> None:
    mine, other = user_create_guest(), user_create_guest()
    sign_up(guest_id=mine.id)
    other.refresh_from_db()
    assert other.is_guest is True
    assert other.email == ""


@pytest.mark.parametrize("kind", ["unknown", "customer", "deleted", "inactive"])
def test_only_a_live_guest_can_be_upgraded(kind: str) -> None:
    if kind == "unknown":
        guest_id = uuid.uuid4()
    elif kind == "customer":
        guest_id = UserFactory.create(is_guest=False).id
    elif kind == "deleted":
        guest_id = UserFactory.create(is_guest=True, deleted_at=timezone.now()).id
    else:
        guest_id = UserFactory.create(is_guest=True, is_active=False).id
    with pytest.raises(ApplicationError) as error:
        sign_up(guest_id=guest_id)
    assert code_of(error) == "guest_not_found"


def test_a_failed_upgrade_leaves_the_guest_untouched() -> None:
    UserFactory.create(email="asha@example.com")
    guest = user_create_guest()
    with pytest.raises(ApplicationError):
        sign_up(email="asha@example.com", guest_id=guest.id)
    guest.refresh_from_db()
    assert guest.is_guest is True
    assert guest.email == ""
    assert not Consent.objects.filter(user=guest).exists()


# --- validation -----------------------------------------------------------------------


@pytest.mark.parametrize(
    "email", ["", "no-at-sign", "a@", "@b.com", "a b@c.com", "x" * 250 + "@a.com"]
)
def test_a_bad_email_is_refused(email: str) -> None:
    with pytest.raises(ApplicationError) as error:
        sign_up(email=email)
    assert code_of(error) == "invalid_email"


@pytest.mark.parametrize("phone", ["9876543210", "+0123456789", "+91abc", "+12", "+" + "9" * 16])
def test_a_bad_phone_is_refused(phone: str) -> None:
    with pytest.raises(ApplicationError) as error:
        sign_up(phone=phone)
    assert code_of(error) == "invalid_phone"


@pytest.mark.parametrize("password", ["short1!", "password123", "12345678901", "asha@example.com"])
def test_a_weak_password_is_refused_with_the_reasons(password: str) -> None:
    with pytest.raises(ApplicationError) as error:
        sign_up(password=password)
    assert code_of(error) == "weak_password"
    assert error.value.extra["messages"]
    assert User.objects.count() == 0


# --- duplicates -----------------------------------------------------------------------


def test_an_email_already_in_use_is_refused_ignoring_case() -> None:
    sign_up(email="asha@example.com")
    with pytest.raises(ApplicationError) as error:
        sign_up(email="ASHA@example.com")
    assert code_of(error) == "email_taken"
    assert User.objects.count() == 1


def test_a_phone_already_in_use_is_refused() -> None:
    sign_up(phone="+919876543210")
    with pytest.raises(ApplicationError) as error:
        sign_up(email="b@example.com", phone="+919876543210")
    assert code_of(error) == "phone_taken"


def test_many_accounts_may_have_no_phone() -> None:
    sign_up(email="a@example.com")
    sign_up(email="b@example.com")
    assert User.objects.filter(phone__isnull=True).count() == 2


def test_a_clash_the_precheck_missed_becomes_a_clean_error(monkeypatch: pytest.MonkeyPatch) -> None:
    """Two signups racing for one email: the database constraint still protects us."""
    sign_up(email="asha@example.com")
    monkeypatch.setattr("shazlo.users.services._check_not_taken", lambda user: None)
    with pytest.raises(ApplicationError) as error:
        sign_up(email="asha@example.com")
    assert code_of(error) == "account_exists"
    assert User.objects.count() == 1
