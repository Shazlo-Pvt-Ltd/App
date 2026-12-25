"""The e2e settings for a browser on this machine, where Core answers plain http.

The browser sends an http origin with its form, which production (behind a proxy that ends TLS)
would not see. And WebKit, unlike Chromium and Firefox, stores no Secure cookie from
http://127.0.0.1, so sign-in would fail with "CSRF cookie not set". `check --deploy` in core-ci
holds production to Secure cookies.
"""

import os

from e2e.settings import *  # noqa: F403

CSRF_TRUSTED_ORIGINS = [os.environ["E2E_ORIGIN"]]
SESSION_COOKIE_SECURE = False
CSRF_COOKIE_SECURE = False
