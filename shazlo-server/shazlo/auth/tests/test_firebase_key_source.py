import importlib
import json
from collections.abc import Iterator
from typing import Any

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicKey
from django.core.exceptions import ImproperlyConfigured

from shazlo.auth import firebase
from shazlo.auth.firebase import GoogleKeySource, KeySourceError, get_verifier
from shazlo.auth.tests.firebase_support import PROJECT_ID, certificate_pem, mint, public_key

URL = "https://keys.example.test/certs"


def source_answering(
    body: object, *, status: int = 200, cache_control: str | None = "public, max-age=19728"
) -> GoogleKeySource:
    headers = {"cache-control": cache_control} if cache_control is not None else {}

    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == URL
        content = body if isinstance(body, str) else json.dumps(body)
        return httpx.Response(status, content=content, headers=headers)

    return GoogleKeySource(URL, transport=httpx.MockTransport(handler))


def test_it_reads_each_certificate_into_a_public_key() -> None:
    fetched = source_answering(
        {"kid-1": certificate_pem(), "kid-2": certificate_pem("second")}
    ).fetch()
    assert set(fetched.keys) == {"kid-1", "kid-2"}
    assert all(isinstance(key, RSAPublicKey) for key in fetched.keys.values())
    assert fetched.keys["kid-1"].public_numbers() == public_key().public_numbers()


def test_how_long_to_keep_the_keys_comes_from_cache_control() -> None:
    fetched = source_answering({"kid-1": certificate_pem()}).fetch()
    assert fetched.max_age_seconds == 19728


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        (None, 3600),  # no header: a safe default
        ("no-cache", 3600),
        ("max-age=5", 60),  # never so short that we would fetch constantly
        ("max-age=999999999", 86400),  # never so long that a key rotation is missed for days
    ],
)
def test_the_keep_time_has_a_default_and_sensible_limits(header: str | None, expected: int) -> None:
    fetched = source_answering({"kid-1": certificate_pem()}, cache_control=header).fetch()
    assert fetched.max_age_seconds == expected


@pytest.mark.parametrize(
    "body",
    [
        {},  # no keys at all
        [],
        "not json at all",
        {"kid-1": "not a certificate"},
        {"kid-1": 12345},
        {"kid-1": None},
        ["kid-1"],
    ],
)
def test_an_answer_we_cannot_use_is_an_error(body: object) -> None:
    with pytest.raises(KeySourceError):
        source_answering(body).fetch()


@pytest.mark.parametrize("status", [404, 500, 503])
def test_a_failed_http_answer_is_an_error(status: int) -> None:
    with pytest.raises(KeySourceError):
        source_answering({"kid-1": certificate_pem()}, status=status).fetch()


def test_a_network_failure_is_an_error() -> None:
    def broken(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timed out", request=request)

    with pytest.raises(KeySourceError):
        GoogleKeySource(URL, transport=httpx.MockTransport(broken)).fetch()


# --- building the verifier from settings ----------------------------------------------


@pytest.fixture(autouse=True)
def fresh_verifier() -> Iterator[None]:
    get_verifier.cache_clear()
    yield
    get_verifier.cache_clear()


def test_the_verifier_is_built_from_settings(
    settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings.FIREBASE_PROJECT_ID = PROJECT_ID
    settings.FIREBASE_ALLOWED_PROVIDERS = ["phone"]
    monkeypatch.setattr(
        firebase.GoogleKeySource,
        "fetch",
        lambda self: firebase.FetchedKeys({"kid-1": public_key()}, 3600),
    )
    verifier = get_verifier()
    assert verifier.verify(mint(provider="phone", phone="+919000000001")).provider == "phone"
    with pytest.raises(firebase.InvalidToken):
        verifier.verify(mint(provider="anonymous"))


def test_the_verifier_is_shared_by_the_whole_process(settings: Any) -> None:
    settings.FIREBASE_PROJECT_ID = PROJECT_ID
    assert get_verifier() is get_verifier()


def test_without_a_project_id_in_settings_it_refuses_to_build(settings: Any) -> None:
    settings.FIREBASE_PROJECT_ID = ""
    with pytest.raises(ImproperlyConfigured):
        get_verifier()


# --- the sign-in methods switch -------------------------------------------------------


def default_methods() -> list[str]:
    """What the settings allow when nobody has set FIREBASE_ALLOWED_PROVIDERS."""
    module = importlib.import_module("config.settings.firebase")
    return list(module.FIREBASE_ALLOWED_PROVIDERS)


def test_phone_sign_in_is_off_by_default_and_the_free_methods_are_on(
    settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings.FIREBASE_PROJECT_ID = PROJECT_ID
    settings.FIREBASE_ALLOWED_PROVIDERS = default_methods()
    monkeypatch.setattr(
        firebase.GoogleKeySource,
        "fetch",
        lambda self: firebase.FetchedKeys({"kid-1": public_key()}, 3600),
    )
    verifier = get_verifier()
    verifier.verify(mint(provider="anonymous"))
    verifier.verify(mint(provider="google.com", email="a@example.com", email_verified=True))
    verifier.verify(mint(provider="password", email="a@example.com"))
    with pytest.raises(firebase.InvalidToken) as error:
        verifier.verify(mint(provider="phone", phone="+919000000001"))
    assert error.value.extra["reason"] == "provider_not_allowed"


def test_adding_phone_to_the_setting_turns_phone_sign_in_on(
    settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings.FIREBASE_PROJECT_ID = PROJECT_ID
    settings.FIREBASE_ALLOWED_PROVIDERS = [*default_methods(), "phone"]
    monkeypatch.setattr(
        firebase.GoogleKeySource,
        "fetch",
        lambda self: firebase.FetchedKeys({"kid-1": public_key()}, 3600),
    )
    identity = get_verifier().verify(mint(provider="phone", phone="+919000000001"))
    assert (identity.provider, identity.phone) == ("phone", "+919000000001")
