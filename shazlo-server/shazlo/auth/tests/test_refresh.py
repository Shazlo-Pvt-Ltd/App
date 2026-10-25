from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from django.db import connection
from django.utils import timezone

from shazlo.auth.jwt import decode_access_token
from shazlo.auth.models import RefreshToken
from shazlo.auth.services import (
    TokenPair,
    guest_start,
    hash_refresh_token,
    issue_token_pair,
    logout,
    logout_all,
    token_refresh,
)
from shazlo.core.exceptions import ApplicationError
from shazlo.users.models import User
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db


def stored(pair: TokenPair) -> RefreshToken:
    return RefreshToken.objects.get(token_hash=hash_refresh_token(pair.refresh_token))


def refused(raw_token: str) -> ApplicationError:
    with pytest.raises(ApplicationError) as error:
        token_refresh(raw_token)
    return error.value


# --- refreshing -----------------------------------------------------------------------


def test_refresh_returns_a_new_pair_for_the_same_user_and_role() -> None:
    user = UserFactory.create(is_guest=False)
    first = issue_token_pair(user)
    refreshed_user, second = token_refresh(first.refresh_token)
    claims = decode_access_token(second.access_token)
    assert refreshed_user.id == user.id
    assert (claims.user_id, claims.role) == (user.id, "customer")
    assert second.refresh_token != first.refresh_token


def test_a_guest_keeps_the_guest_role_when_refreshing() -> None:
    _, first = guest_start()
    _, second = token_refresh(first.refresh_token)
    assert decode_access_token(second.access_token).role == "guest"


def test_the_old_token_is_marked_used_and_the_new_one_stays_in_the_family() -> None:
    first = issue_token_pair(UserFactory.create())
    _, second = token_refresh(first.refresh_token)
    old, new = stored(first), stored(second)
    assert old.used_at is not None
    assert new.used_at is None
    assert new.family_id == old.family_id


def test_a_chain_of_refreshes_keeps_working() -> None:
    pair = issue_token_pair(UserFactory.create())
    for _ in range(3):
        _, pair = token_refresh(pair.refresh_token)
    assert RefreshToken.objects.filter(family_id=stored(pair).family_id).count() == 4


@pytest.mark.parametrize("raw", ["", "not-a-real-token", "a" * 43])
def test_an_unknown_token_is_refused_as_invalid(raw: str) -> None:
    error = refused(raw)
    assert error.extra == {"code": "unauthenticated", "reason": "invalid"}


def test_an_expired_refresh_token_is_refused_as_invalid_not_expired() -> None:
    pair = issue_token_pair(UserFactory.create())
    RefreshToken.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
    assert refused(pair.refresh_token).extra["reason"] == "invalid"


def test_a_revoked_token_is_refused() -> None:
    pair = issue_token_pair(UserFactory.create())
    RefreshToken.objects.update(revoked_at=timezone.now())
    assert refused(pair.refresh_token).extra["reason"] == "invalid"


@pytest.mark.parametrize("change", [{"is_active": False}, {"deleted_at": timezone.now()}])
def test_an_inactive_or_deleted_user_cannot_refresh(change: dict[str, object]) -> None:
    user = UserFactory.create()
    pair = issue_token_pair(user)
    User.objects.filter(pk=user.pk).update(**change)
    assert refused(pair.refresh_token).extra["reason"] == "invalid"


# --- reuse detection ------------------------------------------------------------------


def test_reusing_a_token_is_refused() -> None:
    first = issue_token_pair(UserFactory.create())
    token_refresh(first.refresh_token)
    assert refused(first.refresh_token).extra["reason"] == "invalid"


def test_reuse_revokes_the_whole_family_including_the_newest_token() -> None:
    first = issue_token_pair(UserFactory.create())
    _, second = token_refresh(first.refresh_token)
    refused(first.refresh_token)  # the thief replays the old token
    assert stored(second).revoked_at is not None  # so the real user's newest token is dead too
    assert refused(second.refresh_token).extra["reason"] == "invalid"


def test_the_revocation_is_saved_even_though_the_call_raised() -> None:
    first = issue_token_pair(UserFactory.create())
    token_refresh(first.refresh_token)
    refused(first.refresh_token)
    assert not RefreshToken.objects.filter(
        family_id=stored(first).family_id, revoked_at__isnull=True
    ).exists()


def test_reuse_in_one_family_leaves_the_users_other_devices_alone() -> None:
    user = UserFactory.create()
    phone = issue_token_pair(user)
    tablet = issue_token_pair(user)  # a separate login, so a separate family
    token_refresh(phone.refresh_token)
    refused(phone.refresh_token)
    assert stored(tablet).revoked_at is None
    token_refresh(tablet.refresh_token)  # still works


def test_reuse_does_not_touch_other_users() -> None:
    mine = issue_token_pair(UserFactory.create())
    other = issue_token_pair(UserFactory.create())
    token_refresh(mine.refresh_token)
    refused(mine.refresh_token)
    assert stored(other).revoked_at is None


@pytest.mark.django_db(transaction=True)
def test_two_simultaneous_refreshes_of_one_token_cannot_both_succeed() -> None:
    pair = issue_token_pair(UserFactory.create())

    def attempt(_: int) -> str:
        try:
            token_refresh(pair.refresh_token)
            return "ok"
        except ApplicationError:
            return "refused"
        finally:
            connection.close()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, range(2)))
    assert sorted(results) == ["ok", "refused"]


# --- logout ---------------------------------------------------------------------------


def test_logout_ends_that_devices_session_only() -> None:
    user = UserFactory.create()
    phone = issue_token_pair(user)
    tablet = issue_token_pair(user)
    logout(phone.refresh_token)
    assert refused(phone.refresh_token).extra["reason"] == "invalid"
    token_refresh(tablet.refresh_token)


def test_logout_with_an_older_token_of_the_chain_still_ends_the_session() -> None:
    first = issue_token_pair(UserFactory.create())
    _, second = token_refresh(first.refresh_token)
    logout(first.refresh_token)
    assert refused(second.refresh_token).extra["reason"] == "invalid"


@pytest.mark.parametrize("raw", ["", "not-a-real-token"])
def test_logout_with_an_unknown_token_does_nothing_and_does_not_fail(raw: str) -> None:
    issue_token_pair(UserFactory.create())
    logout(raw)
    assert RefreshToken.objects.filter(revoked_at__isnull=False).count() == 0


def test_logout_twice_is_fine() -> None:
    pair = issue_token_pair(UserFactory.create())
    logout(pair.refresh_token)
    logout(pair.refresh_token)


def test_logout_all_ends_every_session_of_that_user_only() -> None:
    user = UserFactory.create()
    one, two = issue_token_pair(user), issue_token_pair(user)
    other = issue_token_pair(UserFactory.create())
    logout_all(user)
    assert refused(one.refresh_token).extra["reason"] == "invalid"
    assert refused(two.refresh_token).extra["reason"] == "invalid"
    assert stored(other).revoked_at is None
