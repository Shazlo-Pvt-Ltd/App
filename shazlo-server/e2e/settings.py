"""Production settings, with the one difference the end-to-end run needs."""

from config.django.production import *  # noqa: F403

# The stand-in embedding service listens on plain HTTP on 127.0.0.1.
SILENCED_SYSTEM_CHECKS = [*SILENCED_SYSTEM_CHECKS, "catalog.E003"]  # noqa: F405
