"""The limit on Django admin logins. The admin is on the public API host, Django does not limit
its login form, and every attempt runs a slow password hash."""

import logging
from typing import Any

import pytest
import redis
from django.contrib.auth import authenticate, get_user_model
from django.test import Client
from django.urls import reverse

from shazlo.core import admin_site, rate_limit

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("rate_limits")]

PER_IP = admin_site.ADMIN_LOGIN_PER_IP.limit
PER_USERNAME = admin_site.ADMIN_LOGIN_PER_USERNAME.limit
PASSWORD = "the-right-password-1"  # noqa: S105 - a test account's password
WRONG = "not-the-password"  # noqa: S105


@pytest.fixture(autouse=True)
def plain_static_files(settings: Any) -> None:
    """The admin pages link their CSS through the static files manifest, which only collectstatic
    builds (the image does; tests do not)."""
    settings.STORAGES = {
        **settings.STORAGES,
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }


@pytest.fixture
def staff() -> Any:
    return get_user_model().objects.create_user(
        username="staff", email="staff@example.test", password=PASSWORD, is_staff=True
    )


@pytest.fixture
def password_checks(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Counts the times Django's login form asks for a password to be checked."""
    checked: list[str] = []

    def counting(request: Any, **credentials: Any) -> Any:
        checked.append(credentials.get("username", ""))
        return authenticate(request, **credentials)

    monkeypatch.setattr("django.contrib.auth.forms.authenticate", counting)
    return checked


def log_in(
    client: Client, username: str = "staff", password: str = WRONG, *, ip: str = "203.0.113.1"
) -> Any:
    return client.post(
        reverse("admin:login"),
        {"username": username, "password": password},
        REMOTE_ADDR=ip,
    )


@pytest.mark.usefixtures("staff")
def test_an_address_is_refused_after_five_attempts_a_minute() -> None:
    client = Client()
    for _ in range(PER_IP):
        assert log_in(client).status_code == 200  # the form again, with "incorrect"
    refused = log_in(client)
    assert refused.status_code == 429
    assert int(refused["Retry-After"]) > 0
    assert "no-cache" in refused["Cache-Control"]


@pytest.mark.usefixtures("staff")
def test_once_refused_even_the_right_password_is_not_checked(password_checks: list[str]) -> None:
    """Refused before Django looks at the password: no guess, and no slow hash."""
    client = Client()
    for _ in range(PER_IP):
        log_in(client)
    assert log_in(client, password=PASSWORD).status_code == 429
    assert len(password_checks) == PER_IP
    assert "_auth_user_id" not in client.session


@pytest.mark.usefixtures("staff")
def test_a_staff_member_can_still_log_in() -> None:
    client = Client()
    response = log_in(client, password=PASSWORD)
    assert response.status_code == 302
    assert client.session["_auth_user_id"]


@pytest.mark.usefixtures("staff")
def test_another_address_has_its_own_allowance() -> None:
    client = Client()
    for _ in range(PER_IP + 1):
        log_in(client)
    assert log_in(client, ip="198.51.100.2").status_code == 200


@pytest.mark.usefixtures("staff")
def test_showing_the_login_form_is_not_counted() -> None:
    client = Client()
    for _ in range(PER_IP * 3):
        assert client.get(reverse("admin:login"), REMOTE_ADDR="203.0.113.1").status_code == 200
    assert log_in(client).status_code == 200


@pytest.mark.usefixtures("staff")
def test_one_account_is_protected_across_many_addresses() -> None:
    client = Client()
    for number in range(PER_USERNAME):
        assert log_in(client, ip=f"198.51.100.{number + 1}").status_code == 200
    assert log_in(client, ip="192.0.2.200").status_code == 429
    assert log_in(client, username="someone-else", ip="192.0.2.201").status_code == 200


@pytest.mark.usefixtures("staff")
def test_the_username_is_counted_the_way_django_reads_it() -> None:
    """Spaces around it and look-alike forms are the same account to Django, so they share one
    allowance: otherwise each spelling would get its own."""
    # The last is full-width: NFKC turns it into "staff".
    spellings = ["staff", " staff ", "ｓｔａｆｆ"]  # noqa: RUF001
    client = Client()
    for number in range(PER_USERNAME):
        username = spellings[number % len(spellings)]
        assert log_in(client, username, ip=f"198.51.100.{number + 1}").status_code == 200
    assert log_in(client, "ｓｔａｆｆ", ip="192.0.2.200").status_code == 429  # noqa: RUF001


@pytest.mark.usefixtures("staff")
def test_behind_the_proxy_the_address_comes_from_the_client_ip_header(settings: Any) -> None:
    settings.CLIENT_IP_HEADER = "CF-Connecting-IP"
    client = Client()

    def via_proxy(caller: str) -> Any:
        return client.post(
            reverse("admin:login"),
            {"username": f"user-{caller}", "password": WRONG},
            REMOTE_ADDR="10.0.0.5",  # the proxy, the same for everyone
            headers={"CF-Connecting-IP": caller},
        )

    for _ in range(PER_IP):
        assert via_proxy("203.0.113.9").status_code == 200
    assert via_proxy("203.0.113.9").status_code == 429
    assert via_proxy("198.51.100.9").status_code == 200


@pytest.mark.usefixtures("staff")
def test_when_redis_is_down_logging_in_still_works_and_it_is_logged(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    def broken(*args: Any, **kwargs: Any) -> Any:
        raise redis.ConnectionError("redis is down")

    monkeypatch.setattr(rate_limit, "state", broken)
    client = Client()
    with caplog.at_level(logging.ERROR):
        assert log_in(client, password=PASSWORD).status_code == 302
    assert "rate limit store unavailable" in caplog.text


def test_the_limits_are_five_a_minute_per_address_and_ten_an_hour_per_username() -> None:
    limits = (admin_site.ADMIN_LOGIN_PER_IP, admin_site.ADMIN_LOGIN_PER_USERNAME)
    assert [(rule.limit, rule.window_seconds) for rule in limits] == [(5, 60), (10, 3600)]
