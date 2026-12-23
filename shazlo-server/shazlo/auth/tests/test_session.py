"""The request hot path: token to Core user, with the identity cache and the revocation floor."""

import io
import json
import logging
import time
from datetime import UTC, datetime, timedelta
from typing import Any, cast

import pytest
import redis
from asgiref.sync import async_to_sync

from shazlo.auth import session
from shazlo.auth.identity import AuthUnavailable, InvalidToken
from shazlo.auth.session import (
    forget_identity,
    require_recent_sign_in,
    resolve_principal,
    revoke_tokens_issued_before_now,
    verify_identity,
)
from shazlo.auth.tests.firebase_support import FirebaseKit, identity, new_uid
from shazlo.core.exceptions import ApplicationError
from shazlo.core.redis import cache_, state
from shazlo.users.models import User
from shazlo.users.tests.factories import UserFactory

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]


def resolve(token: str, *, strict: bool = False) -> Any:
    return async_to_sync(resolve_principal)(token, strict=strict)


def reason_of(token: str, *, strict: bool = False) -> str:
    with pytest.raises(InvalidToken) as error:
        resolve(token, strict=strict)
    return str(error.value.extra["reason"])


def make_user(uid: str, **fields: Any) -> User:
    return UserFactory.create(external_auth_id=uid, **fields)


def stored(client: Any, key: str) -> bytes | None:
    return cast("bytes | None", client.get(key))


def broken(*args: Any, **kwargs: Any) -> Any:
    raise redis.ConnectionError("redis is down")


# --- who the token belongs to ---------------------------------------------------------


def test_the_token_resolves_to_the_core_user_and_role(firebase: FirebaseKit) -> None:
    uid = new_uid()
    guest = make_user(uid, is_guest=True)
    principal = resolve(firebase.token(uid=uid))
    assert (principal.user_id, principal.role) == (guest.id, "guest")
    assert principal.identity.uid == uid


def test_a_customer_resolves_with_the_customer_role(firebase: FirebaseKit) -> None:
    uid = new_uid()
    make_user(uid, is_guest=False)
    assert resolve(firebase.phone_token(uid=uid)).role == "customer"


def test_a_valid_token_with_no_account_yet_says_so(firebase: FirebaseKit) -> None:
    assert reason_of(firebase.token()) == "no_account"


@pytest.mark.parametrize("change", [{"is_active": False}, {"deleted_at": datetime.now(UTC)}])
def test_a_deleted_or_deactivated_user_is_refused(
    firebase: FirebaseKit, change: dict[str, Any]
) -> None:
    uid = new_uid()
    make_user(uid, **change)
    assert reason_of(firebase.token(uid=uid)) == "account_deleted"
    assert cache_().get(f"auth:id:{uid}") is None  # refusals are never cached


def test_a_bad_token_is_refused_before_anything_else(firebase: FirebaseKit) -> None:
    assert reason_of("garbage") == "invalid"


def test_verify_identity_needs_no_core_account(firebase: FirebaseKit) -> None:
    uid = new_uid()
    verified = async_to_sync(verify_identity)(firebase.token(uid=uid))
    assert verified.uid == uid  # startSession uses this before the user exists


# --- the identity cache ---------------------------------------------------------------


def test_the_first_request_fills_the_cache_and_the_next_skips_postgres(
    firebase: FirebaseKit, django_assert_num_queries: Any
) -> None:
    uid = new_uid()
    make_user(uid, is_guest=True)
    token = firebase.token(uid=uid)
    with django_assert_num_queries(1):  # one indexed lookup on the miss
        resolve(token)
    with django_assert_num_queries(0):  # served from Redis
        resolve(token)


def test_the_cache_entry_holds_only_what_is_needed(firebase: FirebaseKit) -> None:
    uid = new_uid()
    user = make_user(uid, is_guest=True, email="x@example.com")
    resolve(firebase.token(uid=uid))
    raw = stored(cache_(), f"auth:id:{uid}")
    assert raw is not None
    assert json.loads(raw) == {"user_id": str(user.id), "role": "guest"}
    ttl = cache_().ttl(f"auth:id:{uid}")
    assert isinstance(ttl, int)
    assert 0 < ttl <= 300


def test_a_role_change_shows_after_the_cache_entry_is_dropped(firebase: FirebaseKit) -> None:
    uid = new_uid()
    user = make_user(uid, is_guest=True)
    token = firebase.token(uid=uid)
    assert resolve(token).role == "guest"
    User.objects.filter(pk=user.pk).update(is_guest=False)
    assert resolve(token).role == "guest"  # still cached, as designed
    forget_identity(uid)
    assert resolve(token).role == "customer"


def test_a_damaged_cache_entry_is_just_a_miss_and_gets_repaired(
    firebase: FirebaseKit,
) -> None:
    uid = new_uid()
    user = make_user(uid, is_guest=True)
    for junk in (
        b"not json",
        b'{"role": "guest"}',
        b'{"user_id": "x", "role": "guest"}',
        b'{"user_id": "%s", "role": "admin"}' % str(user.id).encode(),
    ):
        cache_().set(f"auth:id:{uid}", junk)
        assert resolve(firebase.token(uid=uid)).user_id == user.id
        assert json.loads(stored(cache_(), f"auth:id:{uid}") or b"{}")["role"] == "guest"


def test_forgetting_an_identity_that_is_not_cached_is_fine() -> None:
    forget_identity(new_uid())


def test_the_database_is_used_when_the_cache_is_down(
    firebase: FirebaseKit, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    uid = new_uid()
    user = make_user(uid, is_guest=True)
    monkeypatch.setattr(session, "cache_", broken)
    with caplog.at_level(logging.WARNING):
        assert resolve(firebase.token(uid=uid)).user_id == user.id
    assert "identity cache unavailable" in caplog.text


# --- the revocation floor -------------------------------------------------------------


def test_a_token_issued_before_the_floor_is_refused(firebase: FirebaseKit) -> None:
    uid = new_uid()
    make_user(uid)
    token = firebase.token(uid=uid)
    assert resolve(token).identity.uid == uid
    revoke_tokens_issued_before_now(uid)
    assert reason_of(token) == "revoked"


def test_a_token_issued_after_the_floor_is_accepted(firebase: FirebaseKit) -> None:
    uid = new_uid()
    make_user(uid)
    revoke_tokens_issued_before_now(uid)
    later = firebase.token(uid=uid, issued_at=datetime.now(UTC) + timedelta(seconds=5))
    assert resolve(later).identity.uid == uid


def test_the_floor_only_affects_that_person(firebase: FirebaseKit) -> None:
    mine, theirs = new_uid(), new_uid()
    make_user(mine)
    make_user(theirs)
    revoke_tokens_issued_before_now(mine)
    assert resolve(firebase.token(uid=theirs)).identity.uid == theirs


def test_the_floor_outlives_the_longest_token_and_then_expires_by_itself() -> None:
    uid = new_uid()
    revoke_tokens_issued_before_now(uid)
    ttl = state().ttl(f"auth:floor:{uid}")
    assert isinstance(ttl, int)
    assert 3600 < ttl <= 3700


def test_the_floor_is_rounded_up_so_a_token_from_the_same_second_is_caught(
    firebase: FirebaseKit,
) -> None:
    uid = new_uid()
    before = time.time()
    revoke_tokens_issued_before_now(uid)
    after = time.time()
    floor = float(stored(state(), f"auth:floor:{uid}") or 0)
    # Above the moment of revoking, so a token stamped with that same whole second is refused,
    # and no later than the next whole second. (Comparing with the clock after the call failed
    # whenever a slow machine crossed into the next second in between.)
    assert before < floor <= int(after) + 1


def test_a_damaged_floor_value_refuses_the_token_instead_of_guessing(
    firebase: FirebaseKit, caplog: pytest.LogCaptureFixture
) -> None:
    uid = new_uid()
    make_user(uid)
    state().set(f"auth:floor:{uid}", "not a number", ex=60)
    with caplog.at_level(logging.ERROR):
        assert reason_of(firebase.token(uid=uid)) == "revoked"
    assert "damaged revocation floor" in caplog.text


def test_a_damaged_floor_is_logged_with_the_uid_that_names_the_key_to_fix(
    firebase: FirebaseKit, production_log: io.StringIO
) -> None:
    uid = new_uid()
    make_user(uid)
    state().set(f"auth:floor:{uid}", "not a number", ex=60)
    assert reason_of(firebase.token(uid=uid)) == "revoked"
    lines = [json.loads(text) for text in production_log.getvalue().splitlines()]
    event = "damaged revocation floor, refusing the token"
    [line] = [line for line in lines if line["event"] == event]
    assert line.get("uid") == uid


# --- Redis trouble --------------------------------------------------------------------


def test_ordinary_requests_work_when_the_revocation_store_is_down_and_it_is_logged(
    firebase: FirebaseKit, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    uid = new_uid()
    make_user(uid)
    monkeypatch.setattr(session, "state", broken)
    with caplog.at_level(logging.ERROR):
        assert resolve(firebase.token(uid=uid)).identity.uid == uid
    assert "revocation store unavailable" in caplog.text


def test_sensitive_requests_are_refused_when_the_revocation_store_is_down(
    firebase: FirebaseKit, monkeypatch: pytest.MonkeyPatch
) -> None:
    uid = new_uid()
    make_user(uid)
    token = firebase.token(uid=uid)
    monkeypatch.setattr(session, "state", broken)
    with pytest.raises(AuthUnavailable) as error:
        resolve(token, strict=True)
    assert error.value.extra["code"] == "service_unavailable"  # the app retries, not signs out


def test_failing_to_record_a_floor_or_drop_the_cache_never_raises(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(session, "state", broken)
    monkeypatch.setattr(session, "cache_", broken)
    with caplog.at_level(logging.ERROR):
        revoke_tokens_issued_before_now(new_uid())
        forget_identity(new_uid())
    assert "could not record a revocation floor" in caplog.text
    assert "could not drop a cached identity" in caplog.text


# --- recent sign-in -------------------------------------------------------------------


def test_a_fresh_sign_in_passes() -> None:
    require_recent_sign_in(identity(signed_in_seconds_ago=30))


def test_an_old_sign_in_is_refused_with_a_code_the_app_can_act_on() -> None:
    with pytest.raises(ApplicationError) as error:
        require_recent_sign_in(identity(signed_in_seconds_ago=301))
    assert error.value.extra["code"] == "sign_in_stale"


def test_the_sign_in_window_is_configurable(settings: Any) -> None:
    settings.FIREBASE_MAX_SIGN_IN_AGE_SECONDS = 3600
    require_recent_sign_in(identity(signed_in_seconds_ago=1800))
