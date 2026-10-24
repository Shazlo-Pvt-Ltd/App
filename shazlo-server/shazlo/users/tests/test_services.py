import pytest

from shazlo.users.models import User, UserProfile
from shazlo.users.services import user_create_guest

pytestmark = pytest.mark.django_db


def test_a_guest_is_marked_as_a_guest_with_no_contact_details() -> None:
    user = user_create_guest()
    assert user.is_guest is True
    assert user.email == ""
    assert user.phone is None


def test_a_guest_has_a_password_nobody_can_use() -> None:
    user = user_create_guest()
    assert user.has_usable_password() is False
    assert user.check_password("") is False
    assert user.check_password("password") is False


def test_a_guest_is_active_and_not_staff() -> None:
    user = user_create_guest()
    assert user.is_active is True
    assert (user.is_staff, user.is_superuser) == (False, False)


def test_a_guest_gets_a_profile() -> None:
    user = user_create_guest()
    assert UserProfile.objects.filter(user=user).exists()


def test_every_guest_gets_a_different_user_and_username() -> None:
    first, second = user_create_guest(), user_create_guest()
    assert first.id != second.id
    assert first.username != second.username
    assert User.objects.count() == 2
