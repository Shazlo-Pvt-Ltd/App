import re

from .base import *

DEBUG = False

# Fake embeddings would make the feed recommend nonsense: refuse to start without the real model.
EMBEDDINGS_REQUIRE_REAL_MODEL = True

# Cloudflare → Caddy → gunicorn: trust the proxy's scheme header.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = env.bool("DJANGO_SECURE_SSL_REDIRECT", default=True)
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
SECURE_HSTS_SECONDS = env.int("DJANGO_SECURE_HSTS_SECONDS", default=60)
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = False
SECURE_CONTENT_TYPE_NOSNIFF = True

# Preload is a one-way commitment; opt in deliberately once HTTPS is settled everywhere.
SILENCED_SYSTEM_CHECKS = ["security.W021"]

# Refuse to start with weak or missing secrets.
from django.core.exceptions import ImproperlyConfigured  # noqa: E402

for _name in ("INTERNAL_HMAC_SECRET_INBOUND", "INTERNAL_HMAC_SECRET_OUTBOUND"):
    if len(globals()[_name]) < 32:
        raise ImproperlyConfigured(f"{_name} must be set to at least 32 characters in production")
if INTERNAL_HMAC_SECRET_INBOUND == INTERNAL_HMAC_SECRET_OUTBOUND:
    # One secret for both directions would let a request Core sent, if captured, pass as a request
    # sent to Core.
    raise ImproperlyConfigured(
        "INTERNAL_HMAC_SECRET_INBOUND and INTERNAL_HMAC_SECRET_OUTBOUND must be different"
    )
# The secret being retired in a rotation is optional, but when it is set it is held to the same
# standard, and it must be a retired secret, not one that is still live.
if INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS:
    if len(INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS) < 32:
        raise ImproperlyConfigured(
            "INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS must be at least 32 characters when set "
            "(leave it empty when no rotation is in progress)"
        )
    if INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS in (
        INTERNAL_HMAC_SECRET_INBOUND,
        INTERNAL_HMAC_SECRET_OUTBOUND,
    ):
        raise ImproperlyConfigured(
            "INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS must not equal INTERNAL_HMAC_SECRET_INBOUND "
            "or INTERNAL_HMAC_SECRET_OUTBOUND"
        )
# The vendor portal's publishing keys: at least one, each long enough, and none reused from the
# other internal secrets (a captured command could otherwise pass as a published event).
if not VENDOR_PUBLISHING_KEYS:
    raise ImproperlyConfigured("VENDOR_PUBLISHING_KEYS must name at least one key in production")
for _key_id, _secret in VENDOR_PUBLISHING_KEYS.items():
    if len(_secret) < 32:
        raise ImproperlyConfigured(
            f"VENDOR_PUBLISHING_KEYS: the secret of {_key_id} must be at least 32 characters"
        )
    if _secret in (INTERNAL_HMAC_SECRET_INBOUND, INTERNAL_HMAC_SECRET_OUTBOUND):
        raise ImproperlyConfigured(
            f"VENDOR_PUBLISHING_KEYS: the secret of {_key_id} must differ from the "
            "INTERNAL_HMAC_SECRET_* secrets"
        )
if not FIREBASE_PROJECT_ID:
    raise ImproperlyConfigured("FIREBASE_PROJECT_ID must be set in production")
if not FIREBASE_PROJECT_NUMBER.isdigit():
    # Without it App Check is not measured, and the project id given by mistake would count every
    # genuine token as invalid.
    raise ImproperlyConfigured(
        "FIREBASE_PROJECT_NUMBER must be set in production to the numeric project number "
        "(Firebase console, Project settings), not the project id"
    )
if not CLIENT_IP_HEADER:
    raise ImproperlyConfigured(
        "CLIENT_IP_HEADER must be set in production, for example CF-Connecting-IP behind "
        "Cloudflare, or REMOTE_ADDR to deliberately use the connection address. Without it "
        "every user would share one rate-limit bucket."
    )
if GRAPHQL_INTROSPECTION:
    raise ImproperlyConfigured("GraphQL introspection must be off in production")
if not GRAPHQL_PERSISTED_QUERIES_ONLY:
    raise ImproperlyConfigured("GraphQL must run persisted queries only in production")
if not re.fullmatch(r"\d{1,9}(\.\d{1,9}){0,3}", MIN_APP_VERSION):
    # The app lets everyone in when it cannot read the minimum, so a typing mistake would quietly
    # switch the forced update off.
    raise ImproperlyConfigured(
        "MIN_APP_VERSION must be one to four numbers with dots, like 4.0.0, "
        f"not {MIN_APP_VERSION!r}"
    )
