import datetime

import pytest

from shazlo.auth.models import RefreshToken
from shazlo.auth.services import delete_account, issue_token_pair, login, token_refresh
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import Address, Consent, Device, Gender, SocialIdentity, User, UserProfile
from shazlo.users.tests.factories import AddressFactory, DeviceFactory, UserFactory

pytestmark = pytest.mark.django_db

PASSWORD = "S3cure-pass-phrase"


def rich_user(email: str = "asha@example.com", phone: str = "+919876543210") -> User:
    user = UserFactory.create(
        is_guest=False,
        email=email,
        phone=phone,
        first_name="Asha",
        last_name="Shah",
        password=PASSWORD,
    )
    UserProfile.objects.create(
        user=user,
        gender=Gender.WOMEN,
        date_of_birth=datetime.date(2000, 1, 1),
        marketing_opt_in=True,
    )
    AddressFactory.create(user=user)
    DeviceFactory.create(user=user)
    SocialIdentity.objects.create(user=user, provider="google", subject=f"g-{user.id}")
    Consent.objects.create(user=user, kind="terms", version="v1")
    return user


def test_deleting_removes_everything_that_identifies_the_person() -> None:
    user = rich_user()
    delete_account(user)
    user.refresh_from_db()
    assert user.email == ""
    assert user.phone is None
    assert (user.first_name, user.last_name) == ("", "")
    assert user.username == f"deleted-{user.id.hex}"
    assert user.has_usable_password() is False
    assert user.is_active is False
    assert user.deleted_at is not None


def test_deleting_removes_addresses_devices_and_social_logins() -> None:
    user = rich_user()
    delete_account(user)
    assert not Address.objects.filter(user=user).exists()
    assert not Device.objects.filter(user=user).exists()
    assert not SocialIdentity.objects.filter(user=user).exists()


def test_deleting_clears_personal_profile_fields_but_keeps_the_row() -> None:
    user = rich_user()
    delete_account(user)
    profile = UserProfile.objects.get(user=user)
    assert profile.date_of_birth is None
    assert profile.gender == Gender.UNSPECIFIED
    assert profile.marketing_opt_in is False


def test_the_user_row_and_consent_records_are_kept() -> None:
    user = rich_user()
    delete_account(user)
    assert User.objects.filter(pk=user.pk).exists()
    assert Consent.objects.filter(user=user).count() == 1


def test_deleting_ends_every_session() -> None:
    user = rich_user()
    pair = issue_token_pair(user)
    issue_token_pair(user)
    delete_account(user)
    assert not RefreshToken.objects.filter(user=user, revoked_at__isnull=True).exists()
    with pytest.raises(ApplicationError):
        token_refresh(pair.refresh_token)


def test_a_deleted_account_can_no_longer_log_in() -> None:
    user = rich_user()
    delete_account(user)
    with pytest.raises(ApplicationError) as error:
        login(identifier="asha@example.com", password=PASSWORD)
    assert error.value.extra["code"] == "invalid_credentials"


def test_the_email_and_phone_can_be_used_again_by_a_new_account() -> None:
    delete_account(rich_user())
    UserFactory.create(email="asha@example.com", phone="+919876543210")  # no clash


def test_deleting_does_not_touch_other_users() -> None:
    other = rich_user(email="other@example.com", phone="+919876543211")
    delete_account(UserFactory.create())
    other.refresh_from_db()
    assert other.is_active is True
    assert other.email == "other@example.com"
    assert Address.objects.filter(user=other).exists()


def test_deleting_twice_is_fine_and_keeps_the_first_deletion_time() -> None:
    user = rich_user()
    delete_account(user)
    first = User.objects.get(pk=user.pk).deleted_at
    delete_account(User.objects.get(pk=user.pk))
    assert first is not None
    assert User.objects.get(pk=user.pk).deleted_at == first


def test_a_guest_can_be_deleted_too() -> None:
    guest = UserFactory.create(is_guest=True, email="")
    delete_account(guest)
    guest.refresh_from_db()
    assert guest.is_active is False
