from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
import pytest
from django.core.exceptions import ImproperlyConfigured

from shazlo.auth.firebase import FirebaseVerifier, KeyCache
from shazlo.auth.identity import InvalidToken
from shazlo.auth.tests.firebase_support import (
    PROJECT_ID,
    FakeKeySource,
    forge_hs256_with_public_key,
    mint,
    payload,
    private_key,
    public_key,
    raw_token,
    tamper_payload,
)

ALLOWED = ("anonymous", "phone", "google.com", "password")


@pytest.fixture
def verifier() -> FirebaseVerifier:
    keys = KeyCache(FakeKeySource({"kid-1": public_key()}))
    return FirebaseVerifier(keys, project_id=PROJECT_ID, allowed_providers=ALLOWED)


def reason_of(verifier: FirebaseVerifier, token: Any) -> str:
    with pytest.raises(InvalidToken) as error:
        verifier.verify(token)
    return str(error.value.extra["reason"])


# --- tokens that must be accepted -----------------------------------------------------


def test_an_anonymous_token_is_accepted(verifier: FirebaseVerifier) -> None:
    identity = verifier.verify(mint(uid="guest-1", provider="anonymous"))
    assert (identity.uid, identity.provider) == ("guest-1", "anonymous")
    assert identity.phone is None
    assert identity.email is None


def test_a_phone_token_carries_the_verified_phone_number(verifier: FirebaseVerifier) -> None:
    identity = verifier.verify(mint(provider="phone", phone="+919000000001"))
    assert (identity.provider, identity.phone) == ("phone", "+919000000001")


def test_a_google_token_carries_the_email_and_whether_it_is_verified(
    verifier: FirebaseVerifier,
) -> None:
    verified = verifier.verify(
        mint(provider="google.com", email="asha@example.com", email_verified=True)
    )
    unverified = verifier.verify(
        mint(provider="google.com", email="asha@example.com", email_verified=False)
    )
    assert (verified.email, verified.email_verified) == ("asha@example.com", True)
    assert unverified.email_verified is False


def test_the_times_in_the_token_are_returned(verifier: FirebaseVerifier) -> None:
    signed_in = datetime.now(UTC) - timedelta(minutes=3)
    identity = verifier.verify(mint(auth_time=signed_in))
    assert abs((identity.auth_time - signed_in).total_seconds()) < 2
    assert identity.expires_at > identity.issued_at


def test_a_little_clock_difference_is_tolerated(verifier: FirebaseVerifier) -> None:
    just_ahead = datetime.now(UTC) + timedelta(seconds=5)
    assert verifier.verify(mint(issued_at=just_ahead, auth_time=just_ahead)).uid == "uid-123"


# --- tokens that must be refused ------------------------------------------------------


def test_an_expired_token_says_expired(verifier: FirebaseVerifier) -> None:
    long_ago = datetime.now(UTC) - timedelta(hours=2)
    assert reason_of(verifier, mint(issued_at=long_ago)) == "expired"


def test_a_token_for_another_project_is_refused(verifier: FirebaseVerifier) -> None:
    assert reason_of(verifier, mint(project_id="someone-elses-project")) == "invalid"


def test_a_wrong_audience_alone_is_refused(verifier: FirebaseVerifier) -> None:
    assert reason_of(verifier, mint(overrides={"aud": "another-audience"})) == "invalid"


def test_a_wrong_issuer_alone_is_refused(verifier: FirebaseVerifier) -> None:
    assert reason_of(verifier, mint(overrides={"iss": "https://evil.example/shazlo-test"})) == (
        "invalid"
    )


def test_a_token_issued_in_the_future_is_refused(verifier: FirebaseVerifier) -> None:
    future = datetime.now(UTC) + timedelta(hours=1)
    assert reason_of(verifier, mint(issued_at=future)) == "invalid"


def test_a_sign_in_time_in_the_future_is_refused(verifier: FirebaseVerifier) -> None:
    future = datetime.now(UTC) + timedelta(hours=1)
    assert reason_of(verifier, mint(auth_time=future)) == "invalid"


@pytest.mark.parametrize("claim", ["exp", "iat", "auth_time", "sub", "aud", "iss"])
def test_a_token_missing_a_required_claim_is_refused(
    verifier: FirebaseVerifier, claim: str
) -> None:
    assert reason_of(verifier, mint(remove=(claim,))) == "invalid"


@pytest.mark.parametrize("uid", ["", "x" * 129])
def test_an_empty_or_oversized_subject_is_refused(verifier: FirebaseVerifier, uid: str) -> None:
    assert reason_of(verifier, mint(overrides={"sub": uid})) == "invalid"


def test_a_non_text_subject_is_refused(verifier: FirebaseVerifier) -> None:
    assert reason_of(verifier, mint(overrides={"sub": 12345})) == "invalid"


@pytest.mark.parametrize("auth_time", ["yesterday", True, None])
def test_a_malformed_sign_in_time_is_refused(verifier: FirebaseVerifier, auth_time: Any) -> None:
    assert reason_of(verifier, mint(overrides={"auth_time": auth_time})) == "invalid"


def test_a_token_without_the_firebase_claim_is_refused(verifier: FirebaseVerifier) -> None:
    assert reason_of(verifier, mint(remove=("firebase",))) == "invalid"


@pytest.mark.parametrize("firebase", ["phone", None, {"identities": {}}, {"sign_in_provider": 5}])
def test_a_malformed_firebase_claim_is_refused(verifier: FirebaseVerifier, firebase: Any) -> None:
    assert reason_of(verifier, mint(overrides={"firebase": firebase})) == "invalid"


@pytest.mark.parametrize(
    "provider", ["custom", "apple.com", "facebook.com", "ANONYMOUS", "PASSWORD"]
)
def test_a_sign_in_method_we_do_not_allow_is_refused(
    verifier: FirebaseVerifier, provider: str
) -> None:
    assert reason_of(verifier, mint(provider=provider)) == "provider_not_allowed"


def test_the_allowed_methods_are_configurable() -> None:
    keys = KeyCache(FakeKeySource())
    phone_only = FirebaseVerifier(keys, project_id=PROJECT_ID, allowed_providers=["phone"])
    assert phone_only.verify(mint(provider="phone", phone="+919000000001")).provider == "phone"
    with pytest.raises(InvalidToken):
        phone_only.verify(mint(provider="anonymous"))


# --- forged and damaged tokens --------------------------------------------------------


def test_a_token_signed_by_someone_elses_key_is_refused(verifier: FirebaseVerifier) -> None:
    assert reason_of(verifier, mint(key_name="attacker")) == "invalid"


def test_changing_the_claims_after_signing_is_refused(verifier: FirebaseVerifier) -> None:
    token = mint(uid="guest-1")
    assert reason_of(verifier, tamper_payload(token, sub="someone-else")) == "invalid"


def test_the_unsigned_algorithm_none_is_refused(verifier: FirebaseVerifier) -> None:
    token = jwt.encode(payload(), "", algorithm="none", headers={"kid": "kid-1"})
    assert reason_of(verifier, token) == "invalid"


def test_the_public_key_used_as_an_hmac_password_is_refused(verifier: FirebaseVerifier) -> None:
    assert reason_of(verifier, forge_hs256_with_public_key()) == "invalid"


@pytest.mark.parametrize("algorithm", ["RS384", "RS512", "PS256"])
def test_other_rsa_algorithms_are_refused(verifier: FirebaseVerifier, algorithm: str) -> None:
    token = jwt.encode(payload(), private_key(), algorithm=algorithm, headers={"kid": "kid-1"})
    assert reason_of(verifier, token) == "invalid"


def test_an_unknown_key_id_is_refused(verifier: FirebaseVerifier) -> None:
    assert reason_of(verifier, mint(kid="not-published")) == "invalid"


def test_a_token_with_no_key_id_is_refused(verifier: FirebaseVerifier) -> None:
    assert reason_of(verifier, mint(kid=None)) == "invalid"


@pytest.mark.parametrize("kid", ["", 5, ["kid-1"], None])
def test_a_malformed_key_id_is_refused(verifier: FirebaseVerifier, kid: Any) -> None:
    assert reason_of(verifier, raw_token({"alg": "RS256", "kid": kid})) == "invalid"


@pytest.mark.parametrize("token", ["", "garbage", "a.b.c", "a.b", "....", " ", None, 123, b"x"])
def test_garbage_is_refused_without_crashing(verifier: FirebaseVerifier, token: Any) -> None:
    assert reason_of(verifier, token) == "invalid"


def test_a_refused_token_never_says_which_check_failed(verifier: FirebaseVerifier) -> None:
    errors = []
    for token in (mint(key_name="attacker"), mint(project_id="other"), "garbage"):
        with pytest.raises(InvalidToken) as error:
            verifier.verify(token)
        errors.append((error.value.message, error.value.extra))
    assert len(set(map(str, errors))) == 1


# --- setup ----------------------------------------------------------------------------


def test_the_verifier_refuses_to_start_without_a_project_id() -> None:
    with pytest.raises(ImproperlyConfigured):
        FirebaseVerifier(KeyCache(FakeKeySource()), project_id="", allowed_providers=ALLOWED)


def test_an_email_and_password_token_is_accepted_with_its_unverified_email(
    verifier: FirebaseVerifier,
) -> None:
    identity = verifier.verify(mint(provider="password", email="asha@example.com"))
    assert (identity.provider, identity.email, identity.email_verified) == (
        "password",
        "asha@example.com",
        False,
    )  # a new account is unverified until the person clicks the link


def test_an_email_and_password_token_reports_when_the_email_has_been_verified(
    verifier: FirebaseVerifier,
) -> None:
    identity = verifier.verify(
        mint(provider="password", email="asha@example.com", email_verified=True)
    )
    assert identity.email_verified is True


def test_email_and_password_can_be_switched_off_by_configuration() -> None:
    keys = KeyCache(FakeKeySource())
    without = FirebaseVerifier(
        keys, project_id=PROJECT_ID, allowed_providers=["anonymous", "phone", "google.com"]
    )
    assert reason_of(without, mint(provider="password", email="a@example.com")) == (
        "provider_not_allowed"
    )
