"""startSession, completeSignUp, me and accountDelete through the real /graphql endpoint, the
way the app will call them."""

import importlib
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import redis
from django.conf import settings

from conftest import GraphQL
from shazlo.auth import session
from shazlo.auth.firebase import get_verifier
from shazlo.auth.tests.firebase_support import FirebaseKit, new_uid
from shazlo.users.models import Address, Consent, User
from shazlo.users.tests.factories import AddressFactory

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

FIELDS = "id role email phone firstName gender"
START = "mutation { startSession { " + FIELDS + " } }"
ME = "{ me { " + FIELDS + " } }"
SIGN_UP = (
    "mutation ($input: CompleteSignUpInput!) { completeSignUp(input: $input) { " + FIELDS + " } }"
)
DELETE = "mutation { accountDelete }"
CONSENT = {
    "input": {
        "termsVersion": settings.LEGAL_TERMS_VERSION,
        "privacyVersion": settings.LEGAL_PRIVACY_VERSION,
        "birthYear": 1995,
    }
}


def error_of(body: dict[str, Any]) -> dict[str, Any]:
    assert "errors" in body, body
    extensions: dict[str, Any] = body["errors"][0]["extensions"]
    return extensions


def reason_of(body: dict[str, Any]) -> str:
    return str(error_of(body)["extra"]["reason"])


def broken(*args: Any, **kwargs: Any) -> Any:
    raise redis.ConnectionError("redis is down")


@pytest.fixture
def guest(graphql: GraphQL, firebase: FirebaseKit) -> tuple[str, dict[str, Any]]:
    """A person who has just opened the app: returns (their Firebase uid, their Core user)."""
    uid = new_uid()
    body = graphql(START, token=firebase.token(uid=uid))
    return uid, body["data"]["startSession"]


# --- startSession ---------------------------------------------------------------------


def test_the_first_launch_creates_a_guest(graphql: GraphQL, firebase: FirebaseKit) -> None:
    me = graphql(START, token=firebase.token())["data"]["startSession"]
    assert me["role"] == "GUEST"
    assert (me["email"], me["phone"], me["firstName"]) == (None, None, "")


def test_starting_again_returns_the_same_account(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, first = guest
    again = graphql(START, token=firebase.token(uid=uid))["data"]["startSession"]
    assert again["id"] == first["id"]
    assert User.objects.filter(external_auth_id=uid).count() == 1


def test_the_account_id_is_the_core_id_never_the_firebase_uid(
    graphql: GraphQL, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, me = guest
    assert me["id"] != uid
    assert User.objects.get(external_auth_id=uid).id.hex == me["id"].replace("-", "")


def test_me_works_right_after_starting(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    assert graphql(ME, token=firebase.token(uid=uid))["data"]["me"] == started


def test_me_never_creates_an_account(graphql: GraphQL, firebase: FirebaseKit) -> None:
    body = graphql(ME, token=firebase.token())
    assert reason_of(body) == "no_account"
    assert User.objects.count() == 0


def test_starting_with_no_token_or_a_bad_one_creates_nothing(
    graphql: GraphQL, firebase: FirebaseKit
) -> None:
    assert reason_of(graphql(START)) == "missing"
    assert reason_of(graphql(START, token="garbage")) == "invalid"
    expired = firebase.token(issued_at=datetime.now(UTC) - timedelta(hours=2))
    assert reason_of(graphql(START, token=expired)) == "expired"
    assert reason_of(graphql(START, token=firebase.token(provider="facebook.com"))) == (
        "provider_not_allowed"
    )
    assert reason_of(graphql(START, token=firebase.token(project_id="other-project"))) == "invalid"
    assert User.objects.count() == 0


# --- completeSignUp -------------------------------------------------------------------


def test_linking_a_phone_and_completing_sign_up_keeps_the_same_account(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    token = firebase.phone_token(uid=uid, phone="+919000000001")
    body = graphql(
        SIGN_UP,
        {"input": {**CONSENT["input"], "firstName": "Asha"}},
        token=token,
    )
    me = body["data"]["completeSignUp"]
    assert me["id"] == started["id"]  # same account: swipes, cart and closets stay
    assert (me["role"], me["phone"], me["firstName"]) == ("CUSTOMER", "+919000000001", "Asha")
    assert Consent.objects.filter(user_id=started["id"]).count() == 2


def test_the_role_changes_for_every_token_straight_away(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, _ = guest
    graphql(ME, token=firebase.token(uid=uid))  # warms the cache with role GUEST
    graphql(SIGN_UP, CONSENT, token=firebase.phone_token(uid=uid))
    # even the old anonymous token now sees the customer role: no stale cache
    assert graphql(ME, token=firebase.token(uid=uid))["data"]["me"]["role"] == "CUSTOMER"


def test_a_google_sign_in_brings_the_verified_email(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, _ = guest
    token = firebase.google_token(uid=uid, email="Asha@Example.com")
    me = graphql(SIGN_UP, CONSENT, token=token)["data"]["completeSignUp"]
    assert (me["role"], me["email"]) == ("CUSTOMER", "asha@example.com")


def test_an_anonymous_sign_in_cannot_complete_sign_up(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, _ = guest
    body = graphql(SIGN_UP, CONSENT, token=firebase.token(uid=uid))
    assert error_of(body)["code"] == "verification_required"


def test_an_old_sign_in_is_asked_to_sign_in_again(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, _ = guest
    long_ago = datetime.now(UTC) - timedelta(hours=1)
    token = firebase.token(uid=uid, provider="phone", phone="+919000000001", auth_time=long_ago)
    assert error_of(graphql(SIGN_UP, CONSENT, token=token))["code"] == "sign_in_stale"


def test_signing_up_twice_is_refused(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, _ = guest
    token = firebase.phone_token(uid=uid)
    graphql(SIGN_UP, CONSENT, token=token)
    assert error_of(graphql(SIGN_UP, CONSENT, token=token))["code"] == "already_signed_up"


def test_consent_is_required(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    blank = {"input": {**CONSENT["input"], "termsVersion": ""}}
    body = graphql(SIGN_UP, blank, token=firebase.phone_token(uid=uid))
    assert error_of(body)["code"] == "consent_required"
    assert User.objects.get(id=started["id"]).is_guest is True


def test_the_gender_chosen_at_sign_up_is_returned_from_then_on(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    assert started["gender"] == "UNSPECIFIED"
    chosen = {"input": {**CONSENT["input"], "gender": "WOMEN"}}
    me = graphql(SIGN_UP, chosen, token=firebase.phone_token(uid=uid))["data"]["completeSignUp"]
    assert me["gender"] == "WOMEN"
    assert graphql(ME, token=firebase.token(uid=uid))["data"]["me"]["gender"] == "WOMEN"


def test_the_birth_year_is_required(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    missing = {"input": {k: v for k, v in CONSENT["input"].items() if k != "birthYear"}}
    body = graphql(SIGN_UP, missing, token=firebase.phone_token(uid=uid))
    assert error_of(body)["extra"] == {
        "code": "validation_error",
        "fields": {"birthYear": "Enter the year you were born"},
    }
    assert User.objects.get(id=started["id"]).is_guest is True


def test_someone_too_young_is_told_so(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    young = {"input": {**CONSENT["input"], "birthYear": datetime.now(UTC).year - 5}}
    body = graphql(SIGN_UP, young, token=firebase.phone_token(uid=uid))
    assert error_of(body)["code"] == "age_below_minimum"
    assert User.objects.get(id=started["id"]).is_guest is True


def test_the_phone_and_email_cannot_be_supplied_by_the_client(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    sneaky = {"input": {**CONSENT["input"], "phone": "+919999999999", "email": "x@example.com"}}
    body = graphql(SIGN_UP, sneaky, token=firebase.phone_token(uid=uid))
    assert "errors" in body  # the schema has no such fields
    assert User.objects.get(id=started["id"]).phone is None


def test_completing_sign_up_without_starting_a_session_says_so(
    graphql: GraphQL, firebase: FirebaseKit
) -> None:
    assert reason_of(graphql(SIGN_UP, CONSENT, token=firebase.phone_token())) == "no_account"


def test_a_phone_number_that_belongs_to_another_account_is_refused(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    other_uid = new_uid()
    graphql(START, token=firebase.token(uid=other_uid))
    graphql(SIGN_UP, CONSENT, token=firebase.phone_token(uid=other_uid, phone="+919000000009"))
    uid, _ = guest
    body = graphql(SIGN_UP, CONSENT, token=firebase.phone_token(uid=uid, phone="+919000000009"))
    assert error_of(body)["code"] == "phone_taken"


# --- accountDelete --------------------------------------------------------------------


def test_deleting_the_account_locks_the_person_out_at_once(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    token = firebase.phone_token(uid=uid)
    graphql(SIGN_UP, CONSENT, token=token)
    assert graphql(DELETE, token=token)["data"]["accountDelete"] is True

    # the token is still cryptographically valid for up to an hour, but is refused now
    assert reason_of(graphql(ME, token=token)) == "revoked"
    assert reason_of(graphql(START, token=token)) == "revoked"
    user = User.objects.get(id=started["id"])
    assert (user.is_active, user.phone, user.email) == (False, None, "")
    assert user.external_auth_id == uid  # kept until Firebase confirms its own deletion


def test_a_token_issued_after_the_deletion_still_cannot_open_the_account(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, _ = guest
    token = firebase.phone_token(uid=uid)
    graphql(SIGN_UP, CONSENT, token=token)
    graphql(DELETE, token=token)
    later = firebase.token(
        uid=uid,
        provider="phone",
        phone="+919000000001",
        issued_at=datetime.now(UTC) + timedelta(seconds=5),
    )
    assert reason_of(graphql(ME, token=later)) == "account_deleted"
    assert reason_of(graphql(START, token=later)) == "account_deleted"


def test_the_data_goes_with_the_account(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    token = firebase.phone_token(uid=uid)
    graphql(SIGN_UP, CONSENT, token=token)
    AddressFactory.create(user=User.objects.get(id=started["id"]))
    graphql(DELETE, token=token)
    assert not Address.objects.filter(user_id=started["id"]).exists()


def test_deleting_needs_a_token_and_a_recent_sign_in(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    assert reason_of(graphql(DELETE)) == "missing"
    stale = firebase.token(uid=uid, auth_time=datetime.now(UTC) - timedelta(hours=1))
    assert error_of(graphql(DELETE, token=stale))["code"] == "sign_in_stale"
    assert User.objects.get(id=started["id"]).is_active is True


def test_one_persons_deletion_does_not_touch_another(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, _ = guest
    other_uid = new_uid()
    other = graphql(START, token=firebase.token(uid=other_uid))["data"]["startSession"]
    graphql(DELETE, token=firebase.token(uid=uid))
    assert graphql(ME, token=firebase.token(uid=other_uid))["data"]["me"]["id"] == other["id"]


# --- when Redis is down ---------------------------------------------------------------


def test_ordinary_requests_keep_working_but_sensitive_ones_are_refused(
    graphql: GraphQL,
    firebase: FirebaseKit,
    guest: tuple[str, dict[str, Any]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    uid, started = guest
    monkeypatch.setattr(session, "state", broken)
    monkeypatch.setattr(session, "cache_", broken)
    # reading works: the database answers instead of the cache
    assert graphql(ME, token=firebase.token(uid=uid))["data"]["me"]["id"] == started["id"]
    # changing or deleting the account does not, because revocation cannot be checked
    sign_up = graphql(SIGN_UP, CONSENT, token=firebase.phone_token(uid=uid))
    delete = graphql(DELETE, token=firebase.phone_token(uid=uid))
    assert error_of(sign_up)["code"] == "service_unavailable"
    assert error_of(delete)["code"] == "service_unavailable"
    user = User.objects.get(id=started["id"])
    assert (user.is_guest, user.is_active) == (True, True)  # nothing happened


# --- the schema -----------------------------------------------------------------------


def test_the_schema_exposes_no_password_or_provider_secret_field(graphql: GraphQL) -> None:
    body = graphql('{ __type(name: "Me") { fields { name } } }')
    names = {field["name"] for field in body["data"]["__type"]["fields"]}
    assert names == {"id", "role", "email", "phone", "firstName", "gender"}


def test_the_old_password_and_token_operations_are_gone(graphql: GraphQL) -> None:
    body = graphql('{ __type(name: "Mutation") { fields { name } } }')
    names = {field["name"] for field in body["data"]["__type"]["fields"]}
    assert {"startSession", "completeSignUp", "accountDelete"} <= names
    assert not names & {"guestStart", "signUp", "login", "refreshToken", "logout", "logoutAll"}


# --- email and password ---------------------------------------------------------------


def test_signing_up_with_email_and_password_needs_the_email_to_be_verified_first(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    # the app linked an email and password to the guest; Firebase marks the email unverified
    unverified = firebase.password_token(uid=uid, email="Asha@Example.com", verified=False)
    assert error_of(graphql(SIGN_UP, CONSENT, token=unverified))["code"] == "email_not_verified"
    assert User.objects.get(id=started["id"]).is_guest is True

    # the person clicks the link; the app refreshes the token, which now says verified
    verified = firebase.password_token(uid=uid, email="Asha@Example.com", verified=True)
    me = graphql(SIGN_UP, CONSENT, token=verified)["data"]["completeSignUp"]
    assert me["id"] == started["id"]  # the same account
    assert (me["role"], me["email"], me["phone"]) == ("CUSTOMER", "asha@example.com", None)


def test_the_email_and_password_customer_can_use_the_app_afterwards(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, _ = guest
    token = firebase.password_token(uid=uid, verified=True)
    graphql(SIGN_UP, CONSENT, token=token)
    assert graphql(ME, token=token)["data"]["me"]["role"] == "CUSTOMER"


def test_a_guest_who_linked_an_unverified_email_can_still_browse_as_a_guest(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, started = guest
    token = firebase.password_token(uid=uid, verified=False)
    assert graphql(ME, token=token)["data"]["me"] == {**started, "role": "GUEST"}


def test_an_email_that_belongs_to_a_google_customer_is_refused_for_a_password_account(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    other_uid = new_uid()
    graphql(START, token=firebase.token(uid=other_uid))
    graphql(SIGN_UP, CONSENT, token=firebase.google_token(uid=other_uid, email="asha@example.com"))
    uid, _ = guest
    body = graphql(
        SIGN_UP,
        CONSENT,
        token=firebase.password_token(uid=uid, email="ASHA@example.com", verified=True),
    )
    assert error_of(body)["code"] == "email_taken"


def test_a_stale_verified_email_and_password_sign_in_is_asked_to_sign_in_again(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, _ = guest
    old = firebase.token(
        uid=uid,
        provider="password",
        email="asha@example.com",
        email_verified=True,
        auth_time=datetime.now(UTC) - timedelta(hours=1),
    )
    assert error_of(graphql(SIGN_UP, CONSENT, token=old))["code"] == "sign_in_stale"


# --- sign-in methods ------------------------------------------------------------------


def test_with_phone_switched_off_a_phone_sign_in_is_refused_before_anything_is_created(
    graphql: GraphQL, firebase: FirebaseKit, settings: Any
) -> None:
    """The default configuration: no SMS can be what signs someone in."""
    module = importlib.import_module("config.settings.firebase")
    settings.FIREBASE_ALLOWED_PROVIDERS = list(module.FIREBASE_ALLOWED_PROVIDERS)
    get_verifier.cache_clear()
    body = graphql(START, token=firebase.phone_token())
    assert reason_of(body) == "provider_not_allowed"
    assert User.objects.count() == 0


def test_a_returning_email_customer_on_a_new_phone_gets_their_account_back(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    """Sign up with email and password, then sign in again elsewhere: Firebase returns the same
    uid, so core finds the same customer. A throwaway guest on the new phone is not involved."""
    uid, started = guest
    graphql(SIGN_UP, CONSENT, token=firebase.password_token(uid=uid, verified=True))

    new_phone_guest = graphql(START, token=firebase.token())["data"]["startSession"]
    assert new_phone_guest["id"] != started["id"]  # a different, empty guest

    signed_in = firebase.password_token(uid=uid, verified=True)
    me = graphql(START, token=signed_in)["data"]["startSession"]
    assert (me["id"], me["role"], me["email"]) == (started["id"], "CUSTOMER", "asha@example.com")
    assert graphql(ME, token=signed_in)["data"]["me"]["id"] == started["id"]


# --- publicConfig ---------------------------------------------------------------------

PUBLIC_CONFIG = "{ publicConfig { signInMethods } }"


def test_public_config_needs_no_sign_in_and_hides_phone_by_default(
    graphql: GraphQL, settings: Any
) -> None:
    module = importlib.import_module("config.settings.firebase")
    settings.FIREBASE_ALLOWED_PROVIDERS = list(module.FIREBASE_ALLOWED_PROVIDERS)
    methods = graphql(PUBLIC_CONFIG)["data"]["publicConfig"]["signInMethods"]
    assert methods == ["GUEST", "GOOGLE", "EMAIL_PASSWORD"]


def test_public_config_offers_phone_only_when_core_accepts_it(
    graphql: GraphQL, settings: Any
) -> None:
    settings.FIREBASE_ALLOWED_PROVIDERS = ["anonymous", "google.com", "password", "phone"]
    methods = graphql(PUBLIC_CONFIG)["data"]["publicConfig"]["signInMethods"]
    assert methods == ["GUEST", "GOOGLE", "EMAIL_PASSWORD", "PHONE"]


def test_public_config_names_the_versions_sign_up_accepts_and_the_oldest_app(
    graphql: GraphQL, settings: Any
) -> None:
    settings.LEGAL_TERMS_VERSION, settings.LEGAL_PRIVACY_VERSION = "t-9", "p-9"
    settings.MIN_APP_VERSION = "4.1.0"
    query = "{ publicConfig { termsVersion privacyVersion minAppVersion } }"
    assert graphql(query)["data"]["publicConfig"] == {
        "termsVersion": "t-9",
        "privacyVersion": "p-9",
        "minAppVersion": "4.1.0",
    }


def test_public_config_names_the_website_that_share_links_open(
    graphql: GraphQL, settings: Any
) -> None:
    settings.PUBLIC_WEB_BASE_URL = "https://web.example.test"
    query = "{ publicConfig { webBaseUrl } }"
    assert graphql(query)["data"]["publicConfig"] == {"webBaseUrl": "https://web.example.test"}


def test_the_versions_public_config_names_are_the_ones_sign_up_accepts(
    graphql: GraphQL, firebase: FirebaseKit, guest: tuple[str, dict[str, Any]]
) -> None:
    uid, _ = guest
    config = graphql("{ publicConfig { termsVersion privacyVersion } }")["data"]["publicConfig"]
    consent = {"input": {**config, "birthYear": 1995}}
    me = graphql(SIGN_UP, consent, token=firebase.phone_token(uid=uid))["data"]["completeSignUp"]
    assert me["role"] == "CUSTOMER"
