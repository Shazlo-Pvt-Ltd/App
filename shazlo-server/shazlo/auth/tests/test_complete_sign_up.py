from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from typing import Any

import pytest
from django.db import connection

from shazlo.auth.services import complete_sign_up
from shazlo.auth.tests.firebase_support import identity, new_uid
from shazlo.core.exceptions import ApplicationError
from shazlo.core.redis import cache_
from shazlo.users.models import Consent, User
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db

TERMS = {"terms_version": "2026-10", "privacy_version": "2026-10"}


def guest(uid: str, **fields: Any) -> User:
    return UserFactory.create(external_auth_id=uid, is_guest=True, email="", **fields)


def refused(who: Any, user: User, **options: Any) -> ApplicationError:
    with pytest.raises(ApplicationError) as error:
        complete_sign_up(who, user.id, **{**TERMS, **options})
    return error.value


# --- the happy paths ------------------------------------------------------------------


def test_a_phone_sign_in_turns_the_guest_into_a_customer_with_the_verified_phone() -> None:
    uid = new_uid()
    user = guest(uid)
    result = complete_sign_up(identity(uid=uid, phone="+919000000001"), user.id, **TERMS)
    assert result.id == user.id  # the same account, so swipes and cart carry over
    assert (result.is_guest, result.phone, result.email) == (False, "+919000000001", "")


def test_a_google_sign_in_brings_the_verified_email() -> None:
    uid = new_uid()
    user = guest(uid)
    who = identity(
        uid=uid, provider="google.com", phone=None, email="Asha@Example.com", email_verified=True
    )
    result = complete_sign_up(who, user.id, **TERMS)
    assert (result.is_guest, result.email, result.phone) == (False, "asha@example.com", None)


def test_the_first_name_is_saved_and_trimmed() -> None:
    uid = new_uid()
    user = guest(uid)
    result = complete_sign_up(identity(uid=uid), user.id, first_name="  Asha  ", **TERMS)
    assert result.first_name == "Asha"


def test_both_consents_are_recorded_with_the_accepted_versions() -> None:
    uid = new_uid()
    user = guest(uid)
    complete_sign_up(identity(uid=uid), user.id, terms_version=" t1 ", privacy_version="p1")
    assert {c.kind: c.version for c in Consent.objects.filter(user=user)} == {
        "terms": "t1",
        "privacy": "p1",
    }


def test_the_cached_guest_role_is_dropped_so_the_next_request_sees_a_customer() -> None:
    uid = new_uid()
    user = guest(uid)
    cache_().set(f"auth:id:{uid}", b"stale")
    complete_sign_up(identity(uid=uid), user.id, **TERMS)
    assert cache_().get(f"auth:id:{uid}") is None


# --- what is refused ------------------------------------------------------------------


def test_an_anonymous_sign_in_proves_nothing_and_is_refused() -> None:
    uid = new_uid()
    user = guest(uid)
    error = refused(identity(uid=uid, provider="anonymous"), user)
    assert error.extra["code"] == "verification_required"
    user.refresh_from_db()
    assert user.is_guest is True


def test_the_anonymous_rule_stands_on_its_own_even_if_the_identity_carried_a_phone() -> None:
    """Real anonymous tokens carry no phone, so the "nothing verified" check would stop them
    anyway. This pins the explicit rule: whatever else the identity holds, an anonymous
    sign-in never completes sign-up."""
    uid = new_uid()
    user = guest(uid)
    odd = replace(identity(uid=uid, provider="anonymous"), phone="+919000000001")
    assert refused(odd, user).extra["code"] == "verification_required"
    user.refresh_from_db()
    assert (user.is_guest, user.phone) == (True, None)


def test_a_google_sign_in_with_an_unverified_email_and_no_phone_is_refused() -> None:
    uid = new_uid()
    user = guest(uid)
    who = identity(
        uid=uid, provider="google.com", phone=None, email="a@example.com", email_verified=False
    )
    assert refused(who, user).extra["code"] == "verification_required"


def test_an_unverified_email_is_never_stored() -> None:
    uid = new_uid()
    user = guest(uid)
    who = identity(uid=uid, phone="+919000000001", email="a@example.com", email_verified=False)
    assert complete_sign_up(who, user.id, **TERMS).email == ""


def test_an_old_sign_in_is_refused_and_changes_nothing() -> None:
    uid = new_uid()
    user = guest(uid)
    error = refused(identity(uid=uid, signed_in_seconds_ago=3600), user)
    assert error.extra["code"] == "sign_in_stale"
    user.refresh_from_db()
    assert user.is_guest is True
    assert not Consent.objects.filter(user=user).exists()


def test_a_customer_cannot_sign_up_again() -> None:
    uid = new_uid()
    customer = UserFactory.create(external_auth_id=uid, is_guest=False)
    assert refused(identity(uid=uid), customer).extra["code"] == "already_signed_up"


@pytest.mark.parametrize(
    "versions",
    [{"terms_version": ""}, {"privacy_version": "  "}, {"terms_version": "v" * 33}],
)
def test_missing_or_oversized_consent_is_refused(versions: dict[str, str]) -> None:
    uid = new_uid()
    user = guest(uid)
    assert refused(identity(uid=uid), user, **versions).extra["code"] == "consent_required"
    user.refresh_from_db()
    assert user.is_guest is True


def test_a_phone_already_belonging_to_someone_else_is_refused() -> None:
    UserFactory.create(phone="+919000000001")
    uid = new_uid()
    user = guest(uid)
    assert refused(identity(uid=uid, phone="+919000000001"), user).extra["code"] == "phone_taken"


def test_an_email_already_belonging_to_someone_else_is_refused_ignoring_case() -> None:
    UserFactory.create(email="asha@example.com")
    uid = new_uid()
    user = guest(uid)
    who = identity(
        uid=uid, provider="google.com", phone=None, email="ASHA@example.com", email_verified=True
    )
    assert refused(who, user).extra["code"] == "email_taken"


def test_a_user_that_was_deleted_in_the_meantime_is_not_found() -> None:
    uid = new_uid()
    user = guest(uid, is_active=False)
    assert refused(identity(uid=uid), user).extra["code"] == "not_found"


def test_other_guests_are_untouched() -> None:
    mine_uid = new_uid()
    mine, other = guest(mine_uid), guest(new_uid())
    complete_sign_up(identity(uid=mine_uid), mine.id, **TERMS)
    other.refresh_from_db()
    assert other.is_guest is True


# --- two at once ----------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_simultaneous_sign_ups_for_one_guest_cannot_both_succeed() -> None:
    uid = new_uid()
    user = guest(uid)

    def attempt(_: int) -> str:
        try:
            complete_sign_up(identity(uid=uid), user.id, **TERMS)
            return "ok"
        except ApplicationError as error:
            return str(error.extra["code"])
        finally:
            connection.close()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = sorted(pool.map(attempt, range(2)))
    assert results == ["already_signed_up", "ok"]
    assert Consent.objects.filter(user=user).count() == 2  # recorded once, not twice


# --- email and password ---------------------------------------------------------------


def password_identity(uid: str, *, verified: bool, **options: Any) -> Any:
    return identity(
        uid=uid,
        provider="password",
        phone=None,
        email=options.pop("email", "Asha@Example.com"),
        email_verified=verified,
        **options,
    )


def test_a_verified_email_and_password_account_becomes_a_customer() -> None:
    uid = new_uid()
    user = guest(uid)
    result = complete_sign_up(password_identity(uid, verified=True), user.id, **TERMS)
    assert result.id == user.id  # the same account, so the guest's data stays
    assert (result.is_guest, result.email, result.phone) == (False, "asha@example.com", None)


def test_an_unverified_email_is_told_to_verify_and_the_guest_is_untouched() -> None:
    uid = new_uid()
    user = guest(uid)
    error = refused(password_identity(uid, verified=False), user)
    assert error.extra["code"] == "email_not_verified"
    user.refresh_from_db()
    assert (user.is_guest, user.email) == (True, "")
    assert not Consent.objects.filter(user=user).exists()


def test_not_verified_is_reported_before_a_stale_sign_in() -> None:
    """Verifying the email can take a while. Someone who has not clicked the link yet must be
    told that, not asked to sign in again first."""
    uid = new_uid()
    user = guest(uid)
    who = password_identity(uid, verified=False, signed_in_seconds_ago=3600)
    assert refused(who, user).extra["code"] == "email_not_verified"


def test_a_verified_email_still_needs_a_recent_sign_in() -> None:
    """The email may be verified long after signing in; the app signs the person in again (the
    password) before completing, which is what Firebase asks for sensitive actions."""
    uid = new_uid()
    user = guest(uid)
    who = password_identity(uid, verified=True, signed_in_seconds_ago=3600)
    assert refused(who, user).extra["code"] == "sign_in_stale"


def test_an_email_already_used_by_a_google_account_cannot_be_used_again() -> None:
    UserFactory.create(email="asha@example.com")
    uid = new_uid()
    user = guest(uid)
    assert refused(password_identity(uid, verified=True), user).extra["code"] == "email_taken"


def test_an_email_account_without_any_email_is_just_unverified() -> None:
    uid = new_uid()
    user = guest(uid)
    who = identity(uid=uid, provider="password", phone=None, email=None, email_verified=False)
    assert refused(who, user).extra["code"] == "verification_required"
