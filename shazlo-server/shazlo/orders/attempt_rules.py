"""Pure: checkout attempts (ADR 0006), their statuses, why one ended, and when two are the same.

    open -> committed                          confirm placed exactly the stored quote
         -> rejected   (cart_changed ...)      confirm found the quote no longer holds
         -> cancelled  (superseded | cancelled_by_customer)
         -> expired    (expired)               not confirmed within ATTEMPT_TTL

Nothing leaves a terminal status, so an attempt the app gave up on can never place an order later.
"""

import enum
import hashlib
import json
from collections.abc import Mapping, Sequence
from datetime import timedelta
from typing import Any

ATTEMPT_TTL = timedelta(minutes=30)


class AttemptStatus(enum.Enum):
    OPEN = "open"
    COMMITTED = "committed"
    REJECTED = "rejected"
    CANCELLED = "cancelled"
    EXPIRED = "expired"


class AttemptReason(enum.Enum):
    SUPERSEDED = "superseded"
    CANCELLED_BY_CUSTOMER = "cancelled_by_customer"
    EXPIRED = "expired"
    CART_CHANGED = "cart_changed"
    PRICE_CHANGED = "price_changed"
    STOCK_UNAVAILABLE = "stock_unavailable"
    NOT_SERVICEABLE = "not_serviceable"
    VENDOR_NOT_APPROVED = "vendor_not_approved"
    PAYMENT_UNAVAILABLE = "payment_unavailable"


# The error codes a confirm can meet, and the rejection each becomes. A code missing here is a
# bug, not a reason, so it is not stored and the attempt stays open.
_REJECTIONS: Mapping[str, AttemptReason] = {
    "cart_changed": AttemptReason.CART_CHANGED,
    "cart_empty": AttemptReason.CART_CHANGED,
    "not_buyable": AttemptReason.CART_CHANGED,
    "price_changed": AttemptReason.PRICE_CHANGED,
    # Commission rates mid-change, or a delivery fee that pushed the total over the limit: both
    # mean the prices the person saw are not the prices now.
    "catalog_updating": AttemptReason.PRICE_CHANGED,
    "order_too_large": AttemptReason.PRICE_CHANGED,
    "stock_unavailable": AttemptReason.STOCK_UNAVAILABLE,
    "not_serviceable": AttemptReason.NOT_SERVICEABLE,
    "vendor_not_approved": AttemptReason.VENDOR_NOT_APPROVED,
    "online_payments_disabled": AttemptReason.PAYMENT_UNAVAILABLE,
    "payment_unavailable": AttemptReason.PAYMENT_UNAVAILABLE,
}


def rejection_reason(code: str) -> AttemptReason | None:
    return _REJECTIONS.get(code)


def intent_of(address_id: str, payment_method: str, note: str) -> str:
    """What the person asked for at start, as a fixed-length fingerprint. A repeated start with
    the same key and the same fingerprint is the same request; a different one is a conflict."""
    payload = json.dumps([address_id, payment_method, note], ensure_ascii=False)
    return hashlib.sha256(payload.encode()).hexdigest()


def _quantities(lines: Sequence[Mapping[str, Any]]) -> dict[str, int]:
    return {str(line["variant_id"]): int(line["quantity"]) for line in lines}


def _prices(quote: Mapping[str, Any]) -> tuple[object, ...]:
    """Every figure the person was shown: each unit price, each vendor's subtotal, delivery fee
    and total, and the grand total."""
    units = {str(line["variant_id"]): line["unit_price_paise"] for line in quote["lines"]}
    groups = sorted(
        (g["vendor_id"], g["subtotal_paise"], g["delivery_fee_paise"], g["total_paise"])
        for g in quote["groups"]
    )
    return units, groups, quote["total_paise"]


def quote_difference(stored: Mapping[str, Any], live: Mapping[str, Any]) -> AttemptReason | None:
    """Why the cart as it is now cannot be placed as the stored quote, or None when it can.
    Lines are compared first: a different cart is reported as that, not as a price change."""
    if _quantities(stored["lines"]) != _quantities(live["lines"]):
        return AttemptReason.CART_CHANGED
    if _prices(stored) != _prices(live):
        return AttemptReason.PRICE_CHANGED
    return None
