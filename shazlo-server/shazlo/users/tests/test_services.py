import pytest

from shazlo.users.models import User, UserProfile
from shazlo.users.services import user_create_guest, user_get_or_create_guest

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


def test_a_guest_can_be_created_linked_to_a_provider_id() -> None:
    user = user_create_guest(external_auth_id="uid-1")
    assert user.external_auth_id == "uid-1"


def test_a_guest_created_without_a_provider_id_has_none() -> None:
    assert user_create_guest().external_auth_id is None


def test_get_or_create_returns_the_existing_user_for_a_known_provider_id() -> None:
    first = user_get_or_create_guest("uid-1")
    again = user_get_or_create_guest("uid-1")
    assert first.id == again.id
    assert User.objects.count() == 1


def test_get_or_create_makes_separate_users_for_separate_provider_ids() -> None:
    assert user_get_or_create_guest("uid-1").id != user_get_or_create_guest("uid-2").id


def test_a_lost_race_returns_the_winners_row_instead_of_failing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Simulate two requests: ours looked, found nobody, and meanwhile another created it."""
    from shazlo.users import services

    winner = user_create_guest(external_auth_id="uid-1")
    real_lookup = services.user_get_by_external_id
    calls = {"count": 0}

    def lookup(uid: str) -> User | None:
        calls["count"] += 1
        return None if calls["count"] == 1 else real_lookup(uid)  # blind on the first look

    monkeypatch.setattr(services, "user_get_by_external_id", lookup)
    assert user_get_or_create_guest("uid-1").id == winner.id
    assert User.objects.filter(external_auth_id="uid-1").count() == 1
