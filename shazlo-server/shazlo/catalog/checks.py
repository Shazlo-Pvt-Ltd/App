"""System checks for the catalog: refuse to start with embeddings that cannot be real."""

from typing import Any

from django.conf import settings
from django.core.checks import Error, register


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
    if settings.USE_MODAL and not settings.MODAL_EMBED_URL:
        errors.append(
            Error(
                "USE_MODAL is on but MODAL_EMBED_URL is empty.",
                hint="Set MODAL_EMBED_URL to the service's address, or turn USE_MODAL off.",
                id="catalog.E002",
            )
        )
    url = settings.MODAL_EMBED_URL
    if settings.USE_MODAL and url and not settings.DEBUG and not url.lower().startswith("https://"):
        # Over plain http the bearer token can be read on the way, and an answer can be swapped
        # for one that skews every product's place in the feed.
        errors.append(
            Error(
                "MODAL_EMBED_URL must use https.",
                hint="Use the service's https:// address.",
                id="catalog.E003",
            )
        )
    return errors
