"""System checks for the catalog: refuse to start with embeddings that cannot be real, or with
a service address or token that could never work (each would hold the whole catalog back)."""

import re
from typing import Any

import httpx
from django.conf import settings
from django.core.checks import Error, register

# What an HTTP header value can carry with nothing around it: printable ASCII, no spaces. A token
# pasted with a trailing newline or a smart quote would fail on every call.
_TOKEN = re.compile(r"[\x21-\x7e]+")


@register()
def embeddings_are_configured(app_configs: Any, **kwargs: Any) -> list[Error]:
    """Without the real service every vector is a stand-in made from a hash of the photo's URL,
    so the feed would run and recommend nonsense. Stop at start-up instead."""
    errors: list[Error] = []
    if settings.EMBEDDINGS_REQUIRE_REAL_MODEL and not settings.USE_MODAL:
        errors.append(
            Error(
                "Embeddings are fake: USE_MODAL is off but this environment needs the real model.",
                hint="Set USE_MODAL=true and MODAL_EMBED_URL.",
                id="catalog.E001",
            )
        )
    if not settings.USE_MODAL:
        return errors
    url = settings.MODAL_EMBED_URL
    if not url:
        errors.append(
            Error(
                "USE_MODAL is on but MODAL_EMBED_URL is empty.",
                hint="Set MODAL_EMBED_URL to the service's address, or turn USE_MODAL off.",
                id="catalog.E002",
            )
        )
    else:
        try:
            parsed = httpx.URL(url)
            usable = bool(parsed.host) and parsed.scheme in ("http", "https")  # host decodes lazily
        except (httpx.InvalidURL, UnicodeError):
            usable = False
        if not usable:
            errors.append(
                Error(
                    "MODAL_EMBED_URL is not a usable address.",
                    hint="Set it to the service's full https:// address.",
                    id="catalog.E004",
                )
            )
        elif parsed.scheme != "https" and not settings.DEBUG:
            # Over plain http the bearer token can be read on the way, and an answer can be
            # swapped for one that skews every product's place in the feed.
            errors.append(
                Error(
                    "MODAL_EMBED_URL must use https.",
                    hint="Use the service's https:// address.",
                    id="catalog.E003",
                )
            )
    token = settings.MODAL_TOKEN
    if token and not _TOKEN.fullmatch(token):
        errors.append(
            Error(
                "MODAL_TOKEN has characters a request header cannot carry.",
                hint="Remove spaces, line breaks and non-ASCII characters (often from pasting).",
                id="catalog.E005",
            )
        )
    return errors
