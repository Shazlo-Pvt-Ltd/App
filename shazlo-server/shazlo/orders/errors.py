"""Errors raised in more than one place in the orders app, so each says the same thing."""

import uuid
from collections.abc import Sequence
from typing import Any

from shazlo.core.exceptions import ApplicationError


def vendor_not_approved(**extra: Any) -> ApplicationError:
    """The vendor is not allowed to sell right now (suspended, rejected, still in review).

    `extra` says what was refused: `productId` for one product, `variantIds` for cart lines.
    """
    return ApplicationError(
        "This seller cannot sell right now", {"code": "vendor_not_approved", **extra}
    )


class LinesWithdrawn(ApplicationError):
    """Cart lines whose product was withdrawn, or whose size was removed. The cart cannot show
    them, so whoever refuses a checkout with this also takes them out (cart_drop_withdrawn): the
    person is told once, and is not stopped again by something they can neither see nor remove."""

    def __init__(self, variant_ids: Sequence[uuid.UUID]) -> None:
        self.variant_ids = list(variant_ids)
        super().__init__(
            "Some items in your cart are no longer available",
            {"code": "cart_changed", "variantIds": [str(v) for v in self.variant_ids]},
        )
