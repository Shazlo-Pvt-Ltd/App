import logging
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from asgiref.sync import async_to_sync

from shazlo.auth import services, session
from shazlo.auth.identity import InvalidToken
from shazlo.auth.services import delete_account
from shazlo.auth.session import resolve_principal
from shazlo.auth.tests.firebase_support import FirebaseKit, identity, new_uid
from shazlo.core.exceptions import ApplicationError
from shazlo.core.redis import cache_, state
from shazlo.users.models import Address, Consent, Device, Gender, SocialIdentity, User, UserProfile
from shazlo.users.tests.factories import AddressFactory, DeviceFactory, UserFactory

pytestmark = pytest.mark.django_db


def rich_user(uid: str, **fields: Any) -> User:
    user = UserFactory.create(
        external_auth_id=uid,
        is_guest=False,
        email="asha@example.com",
        phone="+919000000001",
        first_name="Asha",
        last_name="Shah",
        **fields,
    )
    UserProfile.objects.create(
        user=user,
        gender=Gender.WOMEN,
        date_of_birth=date(2000, 1, 1),
        birth_year=2000,
        marketing_opt_in=True,
    )
    AddressFactory.create(user=user)
    DeviceFactory.create(user=user)
    SocialIdentity.objects.create(user=user, provider="google", subject=f"g-{user.id}")
    Consent.objects.create(user=user, kind="terms", version="v1")
    return user


# --- the Core row ---------------------------------------------------------------------


def test_everything_that_identifies_the_person_is_removed() -> None:
    uid = new_uid()
    user = rich_user(uid)
    delete_account(identity(uid=uid), user.id)
    user.refresh_from_db()
    assert (user.email, user.phone, user.first_name, user.last_name) == ("", None, "", "")
    assert user.username == f"deleted-{user.id.hex}"
    assert user.has_usable_password() is False
    assert user.is_active is False
    assert user.deleted_at is not None


def test_addresses_devices_and_social_logins_are_deleted() -> None:
    uid = new_uid()
    user = rich_user(uid)
    delete_account(identity(uid=uid), user.id)
    assert not Address.objects.filter(user=user).exists()
    assert not Device.objects.filter(user=user).exists()
    assert not SocialIdentity.objects.filter(user=user).exists()


def test_the_profile_is_cleared_but_the_row_and_the_consent_records_stay() -> None:
    uid = new_uid()
    user = rich_user(uid)
    delete_account(identity(uid=uid), user.id)
    profile = UserProfile.objects.get(user=user)
    assert (
        profile.date_of_birth,
        profile.birth_year,
        profile.gender,
        profile.marketing_opt_in,
    ) == (None, None, Gender.UNSPECIFIED, False)
    assert User.objects.filter(pk=user.pk).exists()
    assert Consent.objects.filter(user=user).count() == 1


def test_the_provider_id_stays_until_firebase_confirms_so_the_deletion_can_be_found() -> None:
    uid = new_uid()
    user = rich_user(uid)
    delete_account(identity(uid=uid), user.id)
    user.refresh_from_db()
    assert user.external_auth_id == uid  # the "deletion pending" marker


def test_the_email_and_phone_can_be_used_by_a_new_account() -> None:
    uid = new_uid()
    delete_account(identity(uid=uid), rich_user(uid).id)
    UserFactory.create(email="asha@example.com", phone="+919000000001")  # no clash


def test_other_people_are_untouched() -> None:
    mine, theirs = new_uid(), new_uid()
    other = rich_user(theirs, username="other")
    other.email, other.phone = "other@example.com", "+919000000002"
    other.save()
    delete_account(identity(uid=mine), rich_user(mine, username="me").id)
    other.refresh_from_db()
    assert other.is_active is True
    assert Address.objects.filter(user=other).exists()


def test_a_guest_can_delete_their_account_too() -> None:
    uid = new_uid()
    guest = UserFactory.create(external_auth_id=uid, is_guest=True, email="")
    delete_account(identity(uid=uid, provider="anonymous"), guest.id)
    guest.refresh_from_db()
    assert guest.is_active is False


def test_deleting_twice_is_fine_and_keeps_the_first_deletion_time() -> None:
    uid = new_uid()
    user = rich_user(uid)
    delete_account(identity(uid=uid), user.id)
    first = User.objects.get(pk=user.pk).deleted_at
    delete_account(identity(uid=uid), user.id)
    assert first is not None
    assert User.objects.get(pk=user.pk).deleted_at == first


def test_an_unknown_user_is_refused() -> None:
    with pytest.raises(InvalidToken) as error:
        delete_account(identity(), uuid.uuid4())
    assert error.value.extra["reason"] == "account_deleted"


# --- recent sign-in -------------------------------------------------------------------


def test_an_old_sign_in_cannot_delete_the_account_and_nothing_changes() -> None:
    uid = new_uid()
    user = rich_user(uid)
    with pytest.raises(ApplicationError) as error:
        delete_account(identity(uid=uid, signed_in_seconds_ago=3600), user.id)
    assert error.value.extra["code"] == "sign_in_stale"
    user.refresh_from_db()
    assert user.is_active is True
    assert Address.objects.filter(user=user).exists()
    assert state().get(f"auth:floor:{uid}") is None


# --- the person is locked out at once -------------------------------------------------


def test_the_old_token_stops_working_immediately(firebase: FirebaseKit) -> None:
    uid = new_uid()
    user = rich_user(uid)
    token = firebase.phone_token(uid=uid)
    assert async_to_sync(resolve_principal)(token).user_id == user.id  # works, and is cached
    delete_account(identity(uid=uid), user.id)
    with pytest.raises(InvalidToken) as error:
        async_to_sync(resolve_principal)(token)
    assert error.value.extra["reason"] == "revoked"  # the floor, not the one-hour wait


def test_a_token_issued_after_the_deletion_is_stopped_by_the_inactive_row(
    firebase: FirebaseKit,
) -> None:
    uid = new_uid()
    delete_account(identity(uid=uid), rich_user(uid).id)
    # a token issued a moment later gets past the floor (which only catches earlier ones),
    # so it is the inactive row that must stop it
    later = firebase.token(
        uid=uid,
        provider="phone",
        phone="+919000000001",
        issued_at=datetime.now(UTC) + timedelta(seconds=5),
    )
    with pytest.raises(InvalidToken) as error:
        async_to_sync(resolve_principal)(later)
    assert error.value.extra["reason"] == "account_deleted"


def test_the_cached_identity_is_dropped() -> None:
    uid = new_uid()
    user = rich_user(uid)
    cache_().set(f"auth:id:{uid}", b"cached")
    delete_account(identity(uid=uid), user.id)
    assert cache_().get(f"auth:id:{uid}") is None


def test_a_floor_is_recorded_for_the_person() -> None:
    uid = new_uid()
    delete_account(identity(uid=uid), rich_user(uid).id)
    assert state().get(f"auth:floor:{uid}") is not None


# --- the Firebase deletion is queued after the commit ---------------------------------


def test_the_firebase_deletion_is_queued_only_after_the_transaction_commits(
    monkeypatch: pytest.MonkeyPatch, django_capture_on_commit_callbacks: Any
) -> None:
    queued: list[uuid.UUID] = []
    monkeypatch.setattr(services, "enqueue_firebase_deletion", queued.append)
    uid = new_uid()
    user = rich_user(uid)
    with django_capture_on_commit_callbacks(execute=False) as callbacks:
        delete_account(identity(uid=uid), user.id)
    assert queued == []  # nothing yet: not committed
    for callback in callbacks:
        callback()
    assert queued == [user.id]


def test_a_repeat_deletion_does_not_queue_a_second_firebase_deletion(
    monkeypatch: pytest.MonkeyPatch, django_capture_on_commit_callbacks: Any
) -> None:
    queued: list[uuid.UUID] = []
    monkeypatch.setattr(services, "enqueue_firebase_deletion", queued.append)
    uid = new_uid()
    user = rich_user(uid)
    with django_capture_on_commit_callbacks(execute=True):
        delete_account(identity(uid=uid), user.id)
        delete_account(identity(uid=uid), user.id)
    assert queued == [user.id]


# --- Redis trouble after the commit ---------------------------------------------------


def test_redis_failing_after_the_commit_does_not_undo_or_fail_the_deletion(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    import redis

    def broken(*args: Any, **kwargs: Any) -> Any:
        raise redis.ConnectionError("redis is down")

    monkeypatch.setattr(session, "state", broken)
    monkeypatch.setattr(session, "cache_", broken)
    uid = new_uid()
    user = rich_user(uid)
    with caplog.at_level(logging.ERROR):
        delete_account(identity(uid=uid), user.id)  # does not raise
    user.refresh_from_db()
    assert user.is_active is False  # the row is what actually protects, and it is committed
    assert "could not record a revocation floor" in caplog.text
