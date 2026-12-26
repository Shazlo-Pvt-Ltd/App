import importlib
import sys
import time
from types import ModuleType

import pytest
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.db import connection
from psycopg_pool import PoolTimeout


def test_firebase_defaults_are_safe() -> None:
    # phone OTP costs per SMS, so it is off until someone adds it on purpose
    assert set(settings.FIREBASE_ALLOWED_PROVIDERS) == {"anonymous", "google.com", "password"}
    assert settings.FIREBASE_MAX_SIGN_IN_AGE_SECONDS == 300
    assert settings.AUTH_REVOCATION_FLOOR_SECONDS > 3600  # outlives the longest ID token
    assert settings.FIREBASE_CERTS_URL.startswith("https://")
    assert settings.FIREBASE_APP_CHECK_JWKS_URL.startswith("https://")


def test_internal_defaults_are_safe() -> None:
    assert settings.INTERNAL_HMAC_MAX_SKEW_SECONDS == 60
    assert settings.INTERNAL_CALL_TIMEOUT_SECONDS == 3.0
    assert settings.INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS == ""  # no rotation in progress


STRONG_SECRET = "x" * 40
OTHER_STRONG_SECRET = "y" * 40

# Everything production needs to start. Each test below changes one thing.
GOOD_PRODUCTION_ENV = {
    "INTERNAL_HMAC_SECRET_INBOUND": STRONG_SECRET,
    "INTERNAL_HMAC_SECRET_OUTBOUND": OTHER_STRONG_SECRET,
    "VENDOR_PUBLISHING_KEYS": "k1=" + "p" * 40,
    "DJANGO_ALLOWED_HOSTS": "api.shazlo.store",
    "FIREBASE_PROJECT_ID": "some-project",
    "FIREBASE_PROJECT_NUMBER": "123456789012",
    "CLIENT_IP_HEADER": "CF-Connecting-IP",
}


def forget_settings(monkeypatch: pytest.MonkeyPatch, **changes: str) -> None:
    """Set this environment and drop the cached settings modules, so the next import reads it.

    The settings modules read the environment when first imported. monkeypatch puts everything
    back afterwards."""
    for key, value in {**GOOD_PRODUCTION_ENV, **changes}.items():
        monkeypatch.setenv(key, value)
    for name in (
        "config.django.production",
        "config.django.base",
        "config.settings.accounts",
        "config.settings.catalog",
        "config.settings.internal",
        "config.settings.firebase",
        "config.settings.rate_limit",
    ):
        monkeypatch.delitem(sys.modules, name, raising=False)


def import_production(monkeypatch: pytest.MonkeyPatch, **changes: str) -> ModuleType:
    """Import the production settings as if the server were starting with this environment."""
    forget_settings(monkeypatch, **changes)
    return importlib.import_module("config.django.production")


def test_production_starts_when_everything_is_set(monkeypatch: pytest.MonkeyPatch) -> None:
    module = import_production(monkeypatch)
    assert module.FIREBASE_PROJECT_ID == "some-project"  # type: ignore[attr-defined]
    assert module.CLIENT_IP_HEADER == "CF-Connecting-IP"  # type: ignore[attr-defined]


@pytest.mark.parametrize("key", ["INTERNAL_HMAC_SECRET_INBOUND", "INTERNAL_HMAC_SECRET_OUTBOUND"])
def test_production_refuses_weak_secrets(monkeypatch: pytest.MonkeyPatch, key: str) -> None:
    with pytest.raises(ImproperlyConfigured, match=key):
        import_production(monkeypatch, **{key: "short"})


def test_production_refuses_the_same_secret_in_both_directions(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """With one secret for both, a request Core sent and an eavesdropper captured would be a
    valid request to Core."""
    with pytest.raises(ImproperlyConfigured, match="INBOUND and .*OUTBOUND.* different"):
        import_production(monkeypatch, INTERNAL_HMAC_SECRET_OUTBOUND=STRONG_SECRET)


def test_production_starts_with_a_strong_secret_being_retired(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = import_production(monkeypatch, INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS="z" * 40)
    assert module.INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS == "z" * 40  # type: ignore[attr-defined]


def test_production_starts_with_no_secret_being_retired(monkeypatch: pytest.MonkeyPatch) -> None:
    module = import_production(monkeypatch)
    assert module.INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS == ""  # type: ignore[attr-defined]


def test_production_refuses_a_weak_secret_being_retired(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ImproperlyConfigured, match="INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS"):
        import_production(monkeypatch, INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS="short")


@pytest.mark.parametrize(
    "same_as", ["INTERNAL_HMAC_SECRET_INBOUND", "INTERNAL_HMAC_SECRET_OUTBOUND"]
)
def test_production_refuses_a_retired_secret_that_is_a_current_one(
    monkeypatch: pytest.MonkeyPatch, same_as: str
) -> None:
    """A "previous" secret equal to a live one is a mistake: the rotation did not change what
    Core accepts, or it would let an outbound signature in as an inbound one."""
    current = GOOD_PRODUCTION_ENV[same_as]
    with pytest.raises(ImproperlyConfigured, match="INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS"):
        import_production(monkeypatch, INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS=current)


def test_production_starts_with_two_publishing_keys_during_a_rotation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = import_production(monkeypatch, VENDOR_PUBLISHING_KEYS=f"k1={'p' * 40},k2={'q' * 40}")
    assert module.VENDOR_PUBLISHING_KEYS == {"k1": "p" * 40, "k2": "q" * 40}  # type: ignore[attr-defined]


@pytest.mark.parametrize(
    "keys",
    [
        "",  # none at all: every published event would be refused
        "k1=short",
        f"k1={'p' * 40},k2=short",  # every key, not only the first
        f"k1={STRONG_SECRET}",  # the same as the inbound command secret
        f"k1={OTHER_STRONG_SECRET}",  # the same as the outbound secret
    ],
)
def test_production_refuses_missing_weak_or_reused_publishing_keys(
    monkeypatch: pytest.MonkeyPatch, keys: str
) -> None:
    with pytest.raises(ImproperlyConfigured, match="VENDOR_PUBLISHING_KEYS"):
        import_production(monkeypatch, VENDOR_PUBLISHING_KEYS=keys)


def test_production_refuses_to_start_without_a_firebase_project(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with pytest.raises(ImproperlyConfigured, match="FIREBASE_PROJECT_ID"):
        import_production(monkeypatch, FIREBASE_PROJECT_ID="")


@pytest.mark.parametrize("number", ["", "some-project", "12 34"])
def test_production_refuses_to_start_without_a_numeric_firebase_project_number(
    monkeypatch: pytest.MonkeyPatch, number: str
) -> None:
    """App Check tokens name the project by number. Without it nothing can be measured, and the
    project id pasted by mistake would count every genuine token as invalid."""
    with pytest.raises(ImproperlyConfigured, match="FIREBASE_PROJECT_NUMBER"):
        import_production(monkeypatch, FIREBASE_PROJECT_NUMBER=number)


@pytest.mark.parametrize("blank", ["", "   "])
def test_production_refuses_to_start_without_a_client_ip_header(
    monkeypatch: pytest.MonkeyPatch, blank: str
) -> None:
    """Without it every user behind the proxy would share one rate-limit bucket."""
    with pytest.raises(ImproperlyConfigured, match="CLIENT_IP_HEADER"):
        import_production(monkeypatch, CLIENT_IP_HEADER=blank)


def test_production_accepts_remote_addr_as_a_deliberate_choice(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = import_production(monkeypatch, CLIENT_IP_HEADER="REMOTE_ADDR")
    assert module.CLIENT_IP_HEADER == "REMOTE_ADDR"  # type: ignore[attr-defined]


def test_production_accepts_any_named_header(monkeypatch: pytest.MonkeyPatch) -> None:
    module = import_production(monkeypatch, CLIENT_IP_HEADER="  X-Real-IP  ")
    assert module.CLIENT_IP_HEADER == "X-Real-IP"  # type: ignore[attr-defined]


def test_the_client_ip_header_is_empty_by_default_for_local_development() -> None:
    assert settings.CLIENT_IP_HEADER == ""


def test_production_runs_persisted_queries_only(monkeypatch: pytest.MonkeyPatch) -> None:
    module = import_production(monkeypatch)
    assert module.GRAPHQL_PERSISTED_QUERIES_ONLY is True  # type: ignore[attr-defined]


def test_production_refuses_to_start_accepting_query_text(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The switch reads no environment variable; this is the guard against someone turning it
    off in base.py."""
    forget_settings(monkeypatch)
    base = importlib.import_module("config.django.base")
    monkeypatch.setattr(base, "GRAPHQL_PERSISTED_QUERIES_ONLY", False)
    with pytest.raises(ImproperlyConfigured, match="persisted queries"):
        importlib.import_module("config.django.production")


def test_development_and_tests_accept_query_text() -> None:
    assert settings.GRAPHQL_PERSISTED_QUERIES_ONLY is False


def test_events_are_not_sent_to_vendor_admin_unless_switched_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Until a receiver exists, sending would only fail every event after 15 hours of retries."""
    monkeypatch.delenv("OUTBOX_PUBLISHING_ENABLED", raising=False)
    assert import_production(monkeypatch).OUTBOX_PUBLISHING_ENABLED is False  # type: ignore[attr-defined]
    assert (
        import_production(monkeypatch, OUTBOX_PUBLISHING_ENABLED="true").OUTBOX_PUBLISHING_ENABLED
        is True
    )  # type: ignore[attr-defined]


def test_tests_do_not_send_events_unless_a_test_switches_it_on() -> None:
    assert settings.OUTBOX_PUBLISHING_ENABLED is False


def test_options_in_the_database_url_are_kept(monkeypatch: pytest.MonkeyPatch) -> None:
    """`?sslmode=verify-full` was once dropped, and the connection quietly fell back to TLS that
    checks nothing."""
    module = import_production(
        monkeypatch, DATABASE_URL="postgres://u:p@db.example/shazlo?sslmode=verify-full"
    )
    options = module.DATABASES["default"]["OPTIONS"]  # type: ignore[attr-defined]
    assert options == {"sslmode": "verify-full", "pool": {"timeout": 5.0}}


def test_the_database_pool_is_on_without_options_in_the_url(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = import_production(monkeypatch, DATABASE_URL="postgres://u:p@db.example/shazlo")
    options = module.DATABASES["default"]["OPTIONS"]  # type: ignore[attr-defined]
    assert options == {"pool": {"timeout": 5.0}}


def test_a_worker_may_wait_longer_for_the_database(monkeypatch: pytest.MonkeyPatch) -> None:
    module = import_production(
        monkeypatch, DATABASE_URL="postgres://u:p@db.example/shazlo", DB_POOL_TIMEOUT="30"
    )
    options = module.DATABASES["default"]["OPTIONS"]  # type: ignore[attr-defined]
    assert options == {"pool": {"timeout": 30.0}}


def test_the_pool_takes_these_options() -> None:
    """With the database away, a request fails after the timeout and not after the pool's own 30
    seconds."""
    from django.db.backends.postgresql.base import DatabaseWrapper

    nowhere = {
        **connection.settings_dict,
        "HOST": "127.0.0.1",
        "PORT": "9",
        "OPTIONS": {"pool": {"timeout": 0.2}},
    }
    wrapper = DatabaseWrapper(nowhere, "nowhere")
    started = time.monotonic()
    try:
        with pytest.raises(PoolTimeout, match=r"after 0\.20 sec"):
            wrapper.connect()
    finally:
        wrapper.close_pool()
    assert time.monotonic() - started < 5


@pytest.mark.parametrize("version", ["4", "4.1", "4.10.0", "4.0.0.1"])
def test_production_starts_with_any_plain_minimum_app_version(
    monkeypatch: pytest.MonkeyPatch, version: str
) -> None:
    module = import_production(monkeypatch, MIN_APP_VERSION=version)
    assert version == module.MIN_APP_VERSION  # type: ignore[attr-defined]


@pytest.mark.parametrize(
    "version", ["", "latest", "v4.0.0", "4.0.0-beta", "4..1", "4.0.0\n", "4.0.0.0.0"]
)
def test_production_refuses_a_minimum_app_version_the_app_cannot_compare(
    monkeypatch: pytest.MonkeyPatch, version: str
) -> None:
    """The app lets everyone in when it cannot read the minimum, so a typing mistake would quietly
    switch the forced update off."""
    with pytest.raises(ImproperlyConfigured, match="MIN_APP_VERSION"):
        import_production(monkeypatch, MIN_APP_VERSION=version)


def test_scraped_products_are_shown_only_where_switched_on(monkeypatch: pytest.MonkeyPatch) -> None:
    """Off is what production gets when nobody thinks about it (#159)."""
    monkeypatch.delenv("SHOW_SCRAPED_PRODUCTS", raising=False)
    assert import_production(monkeypatch).SHOW_SCRAPED_PRODUCTS is False  # type: ignore[attr-defined]
    on = import_production(monkeypatch, SHOW_SCRAPED_PRODUCTS="true")
    assert on.SHOW_SCRAPED_PRODUCTS is True  # type: ignore[attr-defined]
