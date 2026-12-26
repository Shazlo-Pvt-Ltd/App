"""Shared pytest fixtures for every module's tests."""

import io
import logging
import uuid
from collections.abc import Callable, Iterator
from typing import Any
from unittest.mock import Mock

import pytest
import structlog
from django.test import Client

from shazlo.auth.firebase import FetchedKeys, GoogleKeySource, get_verifier
from shazlo.auth.tests import firebase_support
from shazlo.core.observability import logging as obs_logging
from shazlo.core.redis import state
from shazlo.feed.selectors import catalog_mean_forget
from shazlo.integrations.tests.fake_r2 import FakePhotoStore
from shazlo.orders.tests.fake_fcm import FakeFcm
from shazlo.orders.tests.fake_razorpay import KEY_ID, WEBHOOK_SECRET, FakeRazorpay

GraphQL = Callable[..., dict[str, Any]]


@pytest.fixture
def firebase(
    settings: Any, monkeypatch: pytest.MonkeyPatch
) -> Iterator[firebase_support.FirebaseKit]:
    """Make Core trust our own test signing keys (no network) and hand back a kit that mints
    the ID tokens a phone would send."""
    settings.FIREBASE_PROJECT_ID = firebase_support.PROJECT_ID
    settings.FIREBASE_ALLOWED_PROVIDERS = ["anonymous", "phone", "google.com", "password"]
    get_verifier.cache_clear()
    monkeypatch.setattr(
        GoogleKeySource,
        "fetch",
        lambda self: FetchedKeys({"kid-1": firebase_support.public_key()}, 3600),
    )
    yield firebase_support.FirebaseKit()
    get_verifier.cache_clear()


@pytest.fixture
def rate_limits(settings: Any) -> Iterator[None]:
    """Turn rate limits on (they are off in tests) with counters no other test can see.

    Each test gets its own key prefix, so nothing is shared and nothing has to be flushed
    from the Redis you may also be using for development.
    """
    prefix = f"test-rl-{uuid.uuid4().hex}"
    settings.RATE_LIMITS_ENABLED = True
    settings.RATE_LIMIT_KEY_PREFIX = prefix
    yield
    client = state()
    for key in client.scan_iter(match=f"{prefix}:*"):
        client.delete(key)


@pytest.fixture(autouse=True)
def _no_catalog_mean_from_another_test() -> None:
    catalog_mean_forget()


@pytest.fixture
def client() -> Client:
    return Client()


@pytest.fixture
def graphql(client: Client) -> GraphQL:
    """Run a GraphQL operation against /graphql and return the decoded JSON body.

    graphql("query { serverVersion }")
    graphql("mutation ($x: Int!) { ... }", variables={"x": 1}, token=access_token)
    """

    def run(
        query: str,
        variables: dict[str, Any] | None = None,
        token: str | None = None,
    ) -> dict[str, Any]:
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        response = client.post(
            "/graphql",
            {"query": query, "variables": variables or {}},
            content_type="application/json",
            headers=headers,
        )
        if response.status_code not in (200, 400):
            pytest.fail(f"unexpected status {response.status_code}: {response.content!r}")
        body: dict[str, Any] = response.json()
        return body

    return run


@pytest.fixture
def photo_store(monkeypatch: pytest.MonkeyPatch) -> FakePhotoStore:
    """R2 switched on, with an in-memory store in place of the real bucket."""
    fake = FakePhotoStore()
    monkeypatch.setattr("shazlo.integrations.r2.photo_store", lambda: fake)
    return fake


@pytest.fixture
def razorpay(settings: Any, monkeypatch: pytest.MonkeyPatch) -> FakeRazorpay:
    """Online payment switched on, with a fake Razorpay in place of the real one."""
    settings.ONLINE_PAYMENTS_ENABLED = True
    settings.USE_RAZORPAY = True
    settings.RAZORPAY_KEY_ID = KEY_ID
    settings.RAZORPAY_KEY_SECRET = "secret"  # noqa: S105 - a fake key for tests
    settings.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET
    fake = FakeRazorpay()
    monkeypatch.setattr("shazlo.orders.online.get_razorpay_client", lambda: fake)
    return fake


@pytest.fixture
def fcm(monkeypatch: pytest.MonkeyPatch) -> FakeFcm:
    """A fake Firebase Cloud Messaging in place of the real one (or the logging stand-in)."""
    fake = FakeFcm()
    monkeypatch.setattr("shazlo.orders.notifications.get_fcm_client", lambda: fake)
    return fake


@pytest.fixture
def production_log(monkeypatch: pytest.MonkeyPatch) -> Iterator[io.StringIO]:
    """Root logging rendered exactly as production renders it, into a buffer."""
    monkeypatch.setattr(obs_logging, "_pid", None)
    monkeypatch.setattr(obs_logging, "_listener", obs_logging._listener)  # restored afterwards
    monkeypatch.setattr(obs_logging.logging.handlers, "QueueListener", Mock())
    root = logging.getLogger()
    saved_handlers, saved_level = root.handlers[:], root.level
    saved_structlog = structlog.get_config()
    obs_logging.setup_logging("INFO")
    formatter = root.handlers[0].formatter
    root.handlers = saved_handlers
    root.setLevel(saved_level)
    structlog.configure(**saved_structlog)

    buffer = io.StringIO()
    handler = logging.StreamHandler(buffer)
    handler.setFormatter(formatter)
    root.addHandler(handler)
    try:
        yield buffer
    finally:
        root.removeHandler(handler)
