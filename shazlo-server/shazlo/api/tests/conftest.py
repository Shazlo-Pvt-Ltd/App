"""Fixtures for the API tests that call the internal (service to service) routes."""

from typing import Any

import pytest

from shazlo.api.tests.internal_support import SECRET


@pytest.fixture
def internal_secret(settings: Any) -> None:
    """The secret the vendor-admin service signs with, as Core is configured to expect it."""
    settings.INTERNAL_HMAC_SECRET_INBOUND = SECRET
    settings.INTERNAL_HMAC_MAX_SKEW_SECONDS = 60
