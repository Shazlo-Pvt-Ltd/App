"""The auth operations through the real /graphql endpoint, the way the app will call them."""

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from django.conf import settings

from conftest import GraphQL
from shazlo.auth.jwt import issue_access_token
from shazlo.users.models import User
from shazlo.users.tests.factories import UserFactory

pytestmark = pytest.mark.django_db

PASSWORD = "S3cure-pass-phrase"
PAYLOAD = "accessToken refreshToken accessExpiresAt me { id role email phone firstName }"

GUEST_START = "mutation { guestStart { " + PAYLOAD + " } }"
SIGN_UP = "mutation ($input: SignUpInput!) { signUp(input: $input) { " + PAYLOAD + " } }"
LOGIN = "mutation ($input: LoginInput!) { login(input: $input) { " + PAYLOAD + " } }"
REFRESH = "mutation ($token: String!) { refreshToken(refreshToken: $token) { " + PAYLOAD + " } }"
LOGOUT = "mutation ($token: String!) { logout(refreshToken: $token) }"
LOGOUT_ALL = "mutation { logoutAll }"
DELETE = "mutation { accountDelete }"
ME = "{ me { id role email phone firstName } }"


def sign_up_input(**overrides: Any) -> dict[str, Any]:
    fields: dict[str, Any] = {
        "email": "asha@example.com",
        "password": PASSWORD,
        "termsVersion": "2026-10",
        "privacyVersion": "2026-10",
    }
    return {"input": {**fields, **overrides}}


def error_of(body: dict[str, Any]) -> dict[str, Any]:
    assert "errors" in body, body
    extensions: dict[str, Any] = body["errors"][0]["extensions"]
    return extensions


def start_guest(graphql: GraphQL) -> dict[str, Any]:
    payload: dict[str, Any] = graphql(GUEST_START)["data"]["guestStart"]
    return payload


def register(graphql: GraphQL, token: str | None = None, **overrides: Any) -> dict[str, Any]:
    body = graphql(SIGN_UP, sign_up_input(**overrides), token=token)
    assert "errors" not in body, body
    payload: dict[str, Any] = body["data"]["signUp"]
    return payload


# --- guest start ----------------------------------------------------------------------


def test_guest_start_returns_tokens_and_a_guest_profile(graphql: GraphQL) -> None:
    payload = start_guest(graphql)
    assert payload["me"]["role"] == "GUEST"
    assert payload["me"]["email"] is None
    assert payload["accessToken"] and payload["refreshToken"]


def test_the_guest_token_works_on_me(graphql: GraphQL) -> None:
    payload = start_guest(graphql)
    me = graphql(ME, token=payload["accessToken"])["data"]["me"]
    assert me["id"] == payload["me"]["id"]
    assert me["role"] == "GUEST"


def test_guest_start_works_even_with_a_garbage_token(graphql: GraphQL) -> None:
    body = graphql(GUEST_START, token="garbage")
    assert body["data"]["guestStart"]["me"]["role"] == "GUEST"


# --- me -------------------------------------------------------------------------------


def test_me_without_a_token_is_unauthenticated(graphql: GraphQL) -> None:
    extensions = error_of(graphql(ME))
    assert (extensions["code"], extensions["extra"]["reason"]) == ("unauthenticated", "missing")


def test_me_with_an_expired_token_says_expired(graphql: GraphQL) -> None:
    long_ago = datetime.now(UTC) - settings.JWT_ACCESS_TTL - timedelta(minutes=1)
    token = issue_access_token(uuid.uuid4(), "customer", now=long_ago)
    assert error_of(graphql(ME, token=token))["extra"]["reason"] == "expired"


def test_me_for_a_user_that_does_not_exist_is_invalid(graphql: GraphQL) -> None:
    token = issue_access_token(uuid.uuid4(), "customer")
    assert error_of(graphql(ME, token=token))["extra"]["reason"] == "invalid"


def test_me_for_a_deactivated_user_is_invalid(graphql: GraphQL) -> None:
    user = UserFactory.create(is_guest=False)
    User.objects.filter(pk=user.pk).update(is_active=False)
    token = issue_access_token(user.id, "customer")
    assert error_of(graphql(ME, token=token))["extra"]["reason"] == "invalid"


# --- sign up --------------------------------------------------------------------------


def test_a_guest_signing_up_keeps_the_same_account(graphql: GraphQL) -> None:
    guest = start_guest(graphql)
    payload = register(graphql, token=guest["accessToken"], firstName="Asha")
    assert payload["me"]["id"] == guest["me"]["id"]
    assert payload["me"]["role"] == "CUSTOMER"
    assert payload["me"]["email"] == "asha@example.com"
    assert payload["me"]["firstName"] == "Asha"
    assert User.objects.count() == 1


def test_sign_up_returns_a_customer_token_that_works(graphql: GraphQL) -> None:
    payload = register(graphql, token=start_guest(graphql)["accessToken"])
    me = graphql(ME, token=payload["accessToken"])["data"]["me"]
    assert me["role"] == "CUSTOMER"


def test_the_guests_old_refresh_token_stops_working_after_sign_up(graphql: GraphQL) -> None:
    guest = start_guest(graphql)
    register(graphql, token=guest["accessToken"])
    body = graphql(REFRESH, {"token": guest["refreshToken"]})
    assert error_of(body)["extra"]["reason"] == "invalid"


def test_signing_up_with_no_token_creates_a_new_customer(graphql: GraphQL) -> None:
    payload = register(graphql)
    assert payload["me"]["role"] == "CUSTOMER"
    assert User.objects.count() == 1


def test_a_customer_cannot_sign_up_again(graphql: GraphQL) -> None:
    first = register(graphql)
    body = graphql(SIGN_UP, sign_up_input(email="b@example.com"), token=first["accessToken"])
    assert error_of(body)["code"] == "already_signed_up"
    assert User.objects.count() == 1


def test_a_bad_token_on_sign_up_is_refused_and_creates_nothing(graphql: GraphQL) -> None:
    guest = start_guest(graphql)
    long_ago = datetime.now(UTC) - settings.JWT_ACCESS_TTL - timedelta(minutes=1)
    expired = issue_access_token(uuid.UUID(guest["me"]["id"]), "guest", now=long_ago)
    body = graphql(SIGN_UP, sign_up_input(), token=expired)
    assert error_of(body)["extra"]["reason"] == "expired"
    assert User.objects.filter(is_guest=True).count() == 1  # the guest is untouched


def test_sign_up_errors_carry_codes_the_app_can_act_on(graphql: GraphQL) -> None:
    register(graphql, email="asha@example.com")
    taken = graphql(SIGN_UP, sign_up_input(email="ASHA@example.com"))
    weak = graphql(SIGN_UP, sign_up_input(email="b@example.com", password="password123"))
    bad_phone = graphql(SIGN_UP, sign_up_input(email="c@example.com", phone="12345"))
    assert error_of(taken)["code"] == "email_taken"
    assert error_of(weak)["code"] == "weak_password"
    assert error_of(weak)["extra"]["messages"]
    assert error_of(bad_phone)["code"] == "invalid_phone"


def test_the_account_id_cannot_be_chosen_by_the_client(graphql: GraphQL) -> None:
    victim = start_guest(graphql)
    attacker = start_guest(graphql)
    body = graphql(
        SIGN_UP,
        {"input": {**sign_up_input()["input"], "guestId": victim["me"]["id"]}},
        token=attacker["accessToken"],
    )
    assert "errors" in body  # the schema has no such field
    assert User.objects.get(id=victim["me"]["id"]).is_guest is True


# --- login ----------------------------------------------------------------------------


def test_login_with_email_and_with_phone(graphql: GraphQL) -> None:
    register(graphql, phone="+919876543210")
    by_email = graphql(LOGIN, {"input": {"identifier": "ASHA@example.com", "password": PASSWORD}})
    by_phone = graphql(LOGIN, {"input": {"identifier": "+91 98765 43210", "password": PASSWORD}})
    assert by_email["data"]["login"]["me"]["role"] == "CUSTOMER"
    assert by_phone["data"]["login"]["me"]["email"] == "asha@example.com"


def test_a_wrong_password_and_an_unknown_account_look_the_same(graphql: GraphQL) -> None:
    register(graphql)
    wrong = graphql(LOGIN, {"input": {"identifier": "asha@example.com", "password": "nope"}})
    unknown = graphql(LOGIN, {"input": {"identifier": "nobody@example.com", "password": "nope"}})
    assert error_of(wrong)["code"] == "invalid_credentials"
    assert wrong["errors"][0]["message"] == unknown["errors"][0]["message"]
    assert error_of(wrong) == error_of(unknown)


def test_passwords_never_reach_the_logs(graphql: GraphQL, caplog: pytest.LogCaptureFixture) -> None:
    secret = "T0p-secret-never-log-me"
    with caplog.at_level(logging.DEBUG):
        graphql(LOGIN, {"input": {"identifier": "asha@example.com", "password": secret}})
        graphql(SIGN_UP, sign_up_input(password=secret))
        graphql(SIGN_UP, sign_up_input(email="x@example.com", password="short"))
    assert secret not in caplog.text
    assert "short" not in caplog.text.replace("shortcut", "")


# --- refresh and logout ---------------------------------------------------------------


def test_refresh_rotates_and_the_old_token_is_dead(graphql: GraphQL) -> None:
    first = start_guest(graphql)
    second = graphql(REFRESH, {"token": first["refreshToken"]})["data"]["refreshToken"]
    assert second["refreshToken"] != first["refreshToken"]
    assert second["me"]["id"] == first["me"]["id"]
    replay = graphql(REFRESH, {"token": first["refreshToken"]})
    assert error_of(replay)["extra"]["reason"] == "invalid"
    # replaying the old token also killed the newest one
    assert "errors" in graphql(REFRESH, {"token": second["refreshToken"]})


def test_refresh_with_garbage_is_invalid(graphql: GraphQL) -> None:
    body = graphql(REFRESH, {"token": "garbage"})
    assert error_of(body)["extra"] == {"code": "unauthenticated", "reason": "invalid"}


def test_logout_ends_the_session_and_is_safe_to_repeat(graphql: GraphQL) -> None:
    session = start_guest(graphql)
    assert graphql(LOGOUT, {"token": session["refreshToken"]})["data"]["logout"] is True
    assert graphql(LOGOUT, {"token": session["refreshToken"]})["data"]["logout"] is True
    assert "errors" in graphql(REFRESH, {"token": session["refreshToken"]})


def test_logout_with_an_unknown_token_still_answers_true(graphql: GraphQL) -> None:
    assert graphql(LOGOUT, {"token": "garbage"})["data"]["logout"] is True


def test_logout_all_needs_a_token_and_ends_every_session(graphql: GraphQL) -> None:
    assert error_of(graphql(LOGOUT_ALL))["extra"]["reason"] == "missing"
    register(graphql)
    login_input = {"input": {"identifier": "asha@example.com", "password": PASSWORD}}
    phone = graphql(LOGIN, login_input)["data"]["login"]
    tablet = graphql(LOGIN, login_input)["data"]["login"]
    assert graphql(LOGOUT_ALL, token=phone["accessToken"])["data"]["logoutAll"] is True
    assert "errors" in graphql(REFRESH, {"token": phone["refreshToken"]})
    assert "errors" in graphql(REFRESH, {"token": tablet["refreshToken"]})


# --- account deletion -----------------------------------------------------------------


def test_deleting_the_account_locks_the_person_out_everywhere(graphql: GraphQL) -> None:
    assert error_of(graphql(DELETE))["extra"]["reason"] == "missing"
    session = register(graphql)
    assert graphql(DELETE, token=session["accessToken"])["data"]["accountDelete"] is True

    # the still-valid access token no longer opens anything
    assert error_of(graphql(ME, token=session["accessToken"]))["extra"]["reason"] == "invalid"
    assert "errors" in graphql(REFRESH, {"token": session["refreshToken"]})
    login_input = {"input": {"identifier": "asha@example.com", "password": PASSWORD}}
    assert error_of(graphql(LOGIN, login_input))["code"] == "invalid_credentials"


def test_a_guest_can_delete_their_account(graphql: GraphQL) -> None:
    guest = start_guest(graphql)
    assert graphql(DELETE, token=guest["accessToken"])["data"]["accountDelete"] is True
    assert User.objects.get(id=guest["me"]["id"]).is_active is False


# --- the schema itself ----------------------------------------------------------------


def test_the_schema_exposes_no_password_or_hash_field(graphql: GraphQL) -> None:
    body = graphql('{ __type(name: "Me") { fields { name } } }')
    names = {field["name"] for field in body["data"]["__type"]["fields"]}
    assert names == {"id", "role", "email", "phone", "firstName"}
