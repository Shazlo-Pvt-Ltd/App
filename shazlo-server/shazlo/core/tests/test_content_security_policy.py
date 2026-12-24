"""The Content-Security-Policy header: on every answer, strict enough that a script injected into
an admin page would not run, and loose enough that the admin itself works."""

from typing import Any

import pytest
from django.contrib.auth import get_user_model
from django.test import Client

from config.settings.csp import content_security_policy
from shazlo.core.tests.test_settings import import_production

HEADER = "Content-Security-Policy"


@pytest.fixture(autouse=True)
def plain_static_files(settings: Any) -> None:
    """The admin's pages name static files, and no manifest is built in a test run."""
    settings.STORAGES = {
        **settings.STORAGES,
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }


def directives(value: str) -> dict[str, list[str]]:
    return {
        name: rest for name, *rest in (part.split() for part in value.split(";") if part.strip())
    }


@pytest.mark.parametrize("path", ["/healthz", "/admin/login/", "/no-such-page", "/api/v1/nothing"])
@pytest.mark.django_db
def test_every_answer_carries_the_policy(client: Client, path: str) -> None:
    policy = directives(client.get(path)[HEADER])
    assert policy["default-src"] == ["'self'"]
    assert policy["object-src"] == ["'none'"]
    assert policy["base-uri"] == ["'none'"]
    assert policy["frame-ancestors"] == ["'none'"]
    assert policy["form-action"] == ["'self'"]


@pytest.mark.django_db
def test_graphql_carries_it_too(client: Client) -> None:
    response = client.post(
        "/graphql", {"query": "{ serverVersion }"}, content_type="application/json"
    )
    assert HEADER in response


def test_production_allows_no_inline_script_and_no_other_site(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    policy = import_production(monkeypatch).SECURE_CSP
    assert list(policy["script-src"]) == ["'self'"]
    assert list(policy["default-src"]) == ["'self'"]
    everything = " ".join(str(source) for sources in policy.values() for source in sources)
    for loose in ("unsafe-eval", "unpkg.com", "jsdelivr.net", "*"):
        assert loose not in everything


@pytest.mark.django_db
def test_no_admin_page_needs_an_inline_script(client: Client) -> None:
    """The policy would silently break such a page, so a Django upgrade that adds one fails here."""
    staff = get_user_model().objects.create_superuser("root", "root@example.test", "pass-word-123")
    client.force_login(staff)
    pages = ["/admin/", "/admin/users/user/", "/admin/users/user/add/", "/admin/reviews/review/"]
    pages += [f"/admin/users/user/{staff.pk}/change/", "/admin/orders/outboxevent/"]
    for page in pages:
        html = client.get(page).content.decode()
        scripts = [tag.split(">")[0] for tag in html.split("<script")[1:]]
        assert scripts, page
        inline = [s for s in scripts if "src=" not in s and "application/json" not in s]
        assert not inline, (page, inline)
        assert " onclick=" not in html and "javascript:" not in html, page


def test_review_photos_may_load_from_r2_when_it_is_on() -> None:
    """A moderator sees the photos on the review's admin page, from the bucket's own address."""
    off = content_security_policy(r2_endpoint_url="")
    assert list(off["img-src"]) == ["'self'", "data:"]
    on = content_security_policy(r2_endpoint_url="https://abc.r2.cloudflarestorage.com/some/path")
    assert list(on["img-src"]) == ["'self'", "data:", "https://abc.r2.cloudflarestorage.com"]
