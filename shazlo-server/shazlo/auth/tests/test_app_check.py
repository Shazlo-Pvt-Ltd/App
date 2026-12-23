import json
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from django.core.exceptions import ImproperlyConfigured

from shazlo.auth.app_check import AppCheckVerifier, JwksKeySource, get_app_check_verifier
from shazlo.auth.firebase import FetchedKeys, KeyCache, KeySourceError
from shazlo.auth.identity import AuthUnavailable, InvalidToken
from shazlo.auth.tests import app_check_support as support
from shazlo.auth.tests.firebase_support import (
    FakeKeySource,
    forge_hs256_with_public_key,
    public_key,
    raw_token,
    tamper_payload,
)

URL = "https://keys.example.test/jwks"


def verifier(source: FakeKeySource | None = None) -> AppCheckVerifier:
    keys = source or FakeKeySource({"app-check-kid-1": public_key()})
    return AppCheckVerifier(KeyCache(keys), project_number=support.PROJECT_NUMBER)


def reason_of(token: str, checker: AppCheckVerifier) -> str:
    with pytest.raises(InvalidToken) as error:
        checker.verify(token)
    return str(error.value.extra["reason"])


# --- the token --------------------------------------------------------------------------


def test_a_genuine_token_gives_the_app_it_was_issued_to() -> None:
    assert verifier().verify(support.mint()) == support.APP_ID


def test_a_token_for_another_project_is_refused() -> None:
    token = support.mint(project_number="999999999999")
    assert reason_of(token, verifier()) == "invalid"


def test_the_issuer_must_name_our_project_number_exactly() -> None:
    # The audience is still ours: only the issuer is wrong.
    token = support.mint(overrides={"iss": "https://firebaseappcheck.googleapis.com/999"})
    assert reason_of(token, verifier()) == "invalid"


def test_an_issuer_that_is_not_app_check_is_refused() -> None:
    token = support.mint(overrides={"iss": f"https://securetoken.google.com/{support.PROJECT_ID}"})
    assert reason_of(token, verifier()) == "invalid"


def test_the_audience_must_include_our_project_number() -> None:
    # Our project id alone is not enough: Google documents the number.
    token = support.mint(overrides={"aud": [f"projects/{support.PROJECT_ID}"]})
    assert reason_of(token, verifier()) == "invalid"


def test_an_expired_token_is_reported_as_expired() -> None:
    issued = datetime.now(UTC) - timedelta(hours=2)
    token = support.mint(issued_at=issued, expires_in=3600)
    assert reason_of(token, verifier()) == "expired"


@pytest.mark.parametrize(
    "not_ours",
    [
        {"project_number": "999999999999"},
        {"overrides": {"aud": [f"projects/{support.PROJECT_ID}"]}},
        {"overrides": {"iss": "https://firebaseappcheck.googleapis.com/9"}},
        {"overrides": {"sub": ""}},
    ],
    ids=["another project", "wrong audience", "wrong issuer", "no app id"],
)
def test_an_expired_token_that_is_not_ours_is_invalid_not_expired(
    not_ours: dict[str, Any],
) -> None:
    """The library checks expiry before the issuer and audience. "Expired" tells us our own app
    sent a stale token; an expired token from anywhere else is no such thing."""
    issued = datetime.now(UTC) - timedelta(hours=2)
    token = support.mint(issued_at=issued, expires_in=3600, **not_ours)
    assert reason_of(token, verifier()) == "invalid"


@pytest.mark.parametrize("claim", ["exp", "sub", "aud", "iss"])
def test_a_token_missing_a_required_claim_is_refused(claim: str) -> None:
    assert reason_of(support.mint(remove=(claim,)), verifier()) == "invalid"


@pytest.mark.parametrize("subject", ["", 12345, "x" * 300])
def test_the_app_id_must_be_a_sensible_string(subject: Any) -> None:
    assert reason_of(support.mint(overrides={"sub": subject}), verifier()) == "invalid"


def test_a_token_signed_by_a_key_google_did_not_publish_is_refused() -> None:
    # Same key id, different private key: the signature does not match.
    assert reason_of(support.mint(key_name="attacker"), verifier()) == "invalid"


def test_a_changed_claim_breaks_the_signature() -> None:
    token = tamper_payload(support.mint(), sub="1:1:android:someone-else")
    assert reason_of(token, verifier()) == "invalid"


def test_the_public_key_used_as_a_password_is_refused() -> None:
    assert reason_of(forge_hs256_with_public_key(kid="app-check-kid-1"), verifier()) == "invalid"


@pytest.mark.parametrize(
    "header",
    [
        {"alg": "none", "typ": "JWT", "kid": "app-check-kid-1"},
        {"alg": "RS512", "typ": "JWT", "kid": "app-check-kid-1"},
        {"alg": "RS256", "typ": "JWT"},  # no key id
        {"alg": "RS256", "typ": "JWT", "kid": ""},
        {"alg": "RS256", "typ": "JOSE", "kid": "app-check-kid-1"},  # typ must be JWT
        {"alg": "RS256", "kid": "app-check-kid-1"},  # no typ
    ],
)
def test_a_header_google_would_not_send_is_refused_before_the_signature(
    header: dict[str, Any],
) -> None:
    source = FakeKeySource({"app-check-kid-1": public_key()})
    assert reason_of(raw_token(header, support.claims()), verifier(source)) == "invalid"
    assert source.calls == 0  # refused without even fetching keys


@pytest.mark.parametrize("token", ["", "garbage", "a.b", "a.b.c"])
def test_garbage_is_invalid(token: str) -> None:
    assert reason_of(token, verifier()) == "invalid"


def test_a_key_outage_is_unavailable_not_invalid() -> None:
    source = FakeKeySource()
    source.fail = True
    with pytest.raises(AuthUnavailable):
        verifier(source).verify(support.mint())


def test_the_project_number_is_required() -> None:
    with pytest.raises(ImproperlyConfigured, match="FIREBASE_PROJECT_NUMBER"):
        AppCheckVerifier(KeyCache(FakeKeySource()), project_number="")


def test_the_shared_verifier_is_built_from_settings(
    settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings.FIREBASE_PROJECT_NUMBER = support.PROJECT_NUMBER
    settings.FIREBASE_APP_CHECK_JWKS_URL = URL
    settings.FIREBASE_CLOCK_SKEW_SECONDS = 60
    asked: list[str] = []

    def fetch(self: JwksKeySource) -> FetchedKeys:
        asked.append(self._url)
        return FetchedKeys({"app-check-kid-1": public_key()}, 3600)

    monkeypatch.setattr(JwksKeySource, "fetch", fetch)
    get_app_check_verifier.cache_clear()
    try:
        shared = get_app_check_verifier()
        assert shared is get_app_check_verifier()
        assert shared.verify(support.mint()) == support.APP_ID  # our project number
        assert reason_of(support.mint(project_number="999999999999"), shared) == "invalid"
        just_expired = datetime.now(UTC) - timedelta(seconds=3630)
        assert shared.verify(support.mint(issued_at=just_expired, expires_in=3600))  # the leeway
        assert asked == [URL]
    finally:
        get_app_check_verifier.cache_clear()


# --- the published keys -----------------------------------------------------------------


def source_answering(
    body: object, *, status: int = 200, cache_control: str | None = "public, max-age=21600"
) -> JwksKeySource:
    headers = {"cache-control": cache_control} if cache_control is not None else {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == URL
        content = body if isinstance(body, str) else json.dumps(body)
        return httpx.Response(status, content=content, headers=headers)

    return JwksKeySource(URL, transport=httpx.MockTransport(handler))


def test_it_reads_each_published_key() -> None:
    fetched = source_answering(
        support.jwks(support.jwk("a"), support.jwk("b", key_name="second"))
    ).fetch()
    assert set(fetched.keys) == {"a", "b"}
    assert fetched.keys["a"].public_numbers() == public_key().public_numbers()


def test_how_long_to_keep_the_keys_comes_from_cache_control() -> None:
    assert source_answering(support.jwks()).fetch().max_age_seconds == 21600


def test_a_key_that_is_not_rsa_is_skipped() -> None:
    other = json.loads(
        jwt.algorithms.ECAlgorithm.to_jwk(ec.generate_private_key(ec.SECP256R1()).public_key())
    )
    other.update({"kid": "ec-key"})
    fetched = source_answering(support.jwks(support.jwk("a"), other)).fetch()
    assert set(fetched.keys) == {"a"}


@pytest.mark.parametrize("kid", [None, "", 7])
def test_a_key_without_a_usable_id_is_skipped_and_the_others_kept(kid: Any) -> None:
    nameless = support.jwk("b", key_name="second")
    nameless["kid"] = kid
    fetched = source_answering(support.jwks(support.jwk("a"), nameless)).fetch()
    assert set(fetched.keys) == {"a"}


@pytest.mark.parametrize(
    "body",
    [
        "not json",
        [],
        {},
        {"keys": []},
        {"keys": "nope"},
        {"keys": [{"kty": "RSA", "n": "AQAB", "e": "AQAB"}]},  # no key id
        {"keys": [{"kid": "x", "kty": "RSA", "n": "%%%", "e": "AQAB"}]},  # not base64
    ],
)
def test_a_document_without_usable_keys_is_a_source_error(body: object) -> None:
    with pytest.raises(KeySourceError):
        source_answering(body).fetch()


def test_an_http_error_is_a_source_error() -> None:
    with pytest.raises(KeySourceError):
        source_answering(support.jwks(), status=503).fetch()
