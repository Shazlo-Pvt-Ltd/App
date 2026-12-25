"""The e2e settings for a browser on this machine: it sends an http origin with its form, which
production (behind a proxy that ends TLS) would not see."""

import os

from e2e.settings import *  # noqa: F403

CSRF_TRUSTED_ORIGINS = [os.environ["E2E_ORIGIN"]]
