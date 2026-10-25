import importlib
import sys

import pytest
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured


def test_firebase_defaults_are_safe() -> None:
    assert set(settings.FIREBASE_ALLOWED_PROVIDERS) == {"anonymous", "phone", "google.com"}
    assert settings.FIREBASE_MAX_SIGN_IN_AGE_SECONDS == 300
    assert settings.AUTH_REVOCATION_FLOOR_SECONDS > 3600  # outlives the longest ID token
    assert settings.FIREBASE_CERTS_URL.startswith("https://")


def test_internal_defaults_are_safe() -> None:
    assert settings.INTERNAL_HMAC_MAX_SKEW_SECONDS == 60
    assert settings.INTERNAL_CALL_TIMEOUT_SECONDS == 3.0


def test_production_refuses_weak_secrets(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "some-project")
    for key in ("INTERNAL_HMAC_SECRET_INBOUND", "INTERNAL_HMAC_SECRET_OUTBOUND"):
        monkeypatch.setenv(key, "short")
    monkeypatch.setenv("DJANGO_ALLOWED_HOSTS", "api.shazlo.store")
    monkeypatch.delitem(sys.modules, "config.django.production", raising=False)
    with pytest.raises(ImproperlyConfigured):
        importlib.import_module("config.django.production")


def test_production_refuses_to_start_without_a_firebase_project(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    long_secret = "x" * 40
    monkeypatch.setenv("INTERNAL_HMAC_SECRET_INBOUND", long_secret)
    monkeypatch.setenv("INTERNAL_HMAC_SECRET_OUTBOUND", long_secret)
    monkeypatch.setenv("DJANGO_ALLOWED_HOSTS", "api.shazlo.store")
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "")
    # the settings modules read the environment when first imported, so force a fresh read
    for name in (
        "config.django.production",
        "config.django.base",
        "config.settings.internal",
        "config.settings.firebase",
    ):
        monkeypatch.delitem(sys.modules, name, raising=False)
    with pytest.raises(ImproperlyConfigured, match="FIREBASE_PROJECT_ID"):
        importlib.import_module("config.django.production")


def test_production_starts_with_a_firebase_project_and_strong_secrets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    long_secret = "x" * 40
    monkeypatch.setenv("INTERNAL_HMAC_SECRET_INBOUND", long_secret)
    monkeypatch.setenv("INTERNAL_HMAC_SECRET_OUTBOUND", long_secret)
    monkeypatch.setenv("DJANGO_ALLOWED_HOSTS", "api.shazlo.store")
    monkeypatch.setenv("FIREBASE_PROJECT_ID", "some-project")
    for name in (
        "config.django.production",
        "config.django.base",
        "config.settings.internal",
        "config.settings.firebase",
    ):
        monkeypatch.delitem(sys.modules, name, raising=False)
    module = importlib.import_module("config.django.production")
    assert module.FIREBASE_PROJECT_ID == "some-project"  # type: ignore[attr-defined]
