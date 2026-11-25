"""Errors raised in more than one place in the orders app, so each says the same thing."""

from typing import Any

from shazlo.core.exceptions import ApplicationError


def vendor_not_approved(**extra: Any) -> ApplicationError:
    """The vendor is not allowed to sell right now (suspended, rejected, still in review).

    `extra` says what was refused: `productId` for one product, `variantIds` for cart lines.
    """
    return ApplicationError(
        "This seller cannot sell right now", {"code": "vendor_not_approved", **extra}
    )
