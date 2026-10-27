from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from typing import Any

import pytest
from django.db import connection

from shazlo.auth.identity import InvalidToken
from shazlo.auth.services import start_session
from shazlo.auth.tests.firebase_support import identity, new_uid
from shazlo.users.models import User, UserProfile
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db


def test_the_first_sighting_creates_a_guest_linked_to_the_provider_id() -> None:
    who = identity(provider="anonymous")
    user = start_session(who)
    assert user.is_guest is True
    assert user.external_auth_id == who.uid
    assert (user.email, user.phone) == ("", None)
    assert user.has_usable_password() is False
    assert UserProfile.objects.filter(user=user).exists()


def test_calling_again_returns_the_same_user_and_creates_nothing() -> None:
    who = identity(provider="anonymous")
    first, second = start_session(who), start_session(who)
    assert first.id == second.id
    assert User.objects.count() == 1


def test_a_returning_person_costs_one_lookup_and_writes_nothing(
    django_assert_num_queries: Any,
) -> None:
    """Every app launch calls startSession. For someone who already has an account it must be a
    single indexed lookup, not an attempted insert that fails and is rolled back."""
    who = identity(provider="anonymous")
    start_session(who)
    with django_assert_num_queries(1):
        start_session(who)


def test_different_people_get_different_users() -> None:
    one = start_session(identity(provider="anonymous"))
    two = start_session(identity(provider="anonymous"))
    assert one.id != two.id
    assert one.username != two.username


def test_a_phone_sign_in_seen_for_the_first_time_still_starts_as_a_guest() -> None:
    """Becoming a customer needs the terms and privacy consent, which only
    completeSignUp records. The phone number is not copied here."""
    user = start_session(identity(provider="phone", phone="+919000000001"))
    assert user.is_guest is True
    assert user.phone is None


def test_a_returning_customer_keeps_their_account() -> None:
    uid = new_uid()
    customer = UserFactory.create(external_auth_id=uid, is_guest=False, email="a@example.com")
    assert start_session(identity(uid=uid)).id == customer.id
    customer.refresh_from_db()
    assert customer.is_guest is False  # starting a session never downgrades anyone


@pytest.mark.parametrize("change", [{"is_active": False}, {"deleted_at": datetime.now(UTC)}])
def test_a_deleted_or_deactivated_account_is_refused(change: dict[str, object]) -> None:
    uid = new_uid()
    UserFactory.create(external_auth_id=uid, **change)
    with pytest.raises(InvalidToken) as error:
        start_session(identity(uid=uid))
    assert error.value.extra["reason"] == "account_deleted"
    assert User.objects.filter(external_auth_id=uid).count() == 1  # no second account made


@pytest.mark.django_db(transaction=True)
def test_many_simultaneous_first_calls_create_exactly_one_user() -> None:
    who = identity(provider="anonymous")

    def call(_: int) -> str:
        try:
            return str(start_session(who).id)
        finally:
            connection.close()

    with ThreadPoolExecutor(max_workers=8) as pool:
        ids = list(pool.map(call, range(16)))
    assert len(set(ids)) == 1
    assert User.objects.filter(external_auth_id=who.uid).count() == 1
