"""Pure: order money, in whole paise. No floats anywhere, so no cent-sized surprises.

Rules (checked by tests/test_pricing.py):
- A line is unit price times quantity.
- Commission is worked out once on the order's goods subtotal, not line by line, so rounding
  never builds up. It rounds half up, to the whole paisa.
- The vendor's net is the subtotal minus commission. The delivery fee is not the vendor's.
- total = subtotal + delivery fee - discount, and is never negative.
- A cart with several vendors becomes one order per vendor, each priced on its own, each with
  its own delivery fee (they are separate deliveries).
"""

from collections.abc import Sequence
from dataclasses import dataclass

BPS_DENOMINATOR = 10_000  # basis points: 100 bps = 1%


class PricingError(ValueError):
    """The numbers do not make sense (negative price, no lines, mixed commission...)."""


@dataclass(frozen=True)
class PricedLine:
    vendor_id: str
    variant_id: str
    unit_price_paise: int
    quantity: int
    commission_bps: int


@dataclass(frozen=True)
class OrderTotals:
    subtotal_paise: int
    delivery_fee_paise: int
    discount_paise: int
    total_paise: int
    commission_bps: int
    commission_paise: int
    vendor_net_paise: int


def line_total(unit_price_paise: int, quantity: int) -> int:
    if unit_price_paise < 0:
        raise PricingError("price cannot be negative")
    if quantity < 1:
        raise PricingError("quantity must be at least 1")
    return unit_price_paise * quantity


def commission_paise(subtotal_paise: int, commission_bps: int) -> int:
    """`subtotal * bps / 10000`, rounded half up to a whole paisa, in integer arithmetic."""
    if subtotal_paise < 0:
        raise PricingError("subtotal cannot be negative")
    if not 0 <= commission_bps <= BPS_DENOMINATOR:
        raise PricingError("commission must be between 0 and 10000 basis points")
    return (subtotal_paise * commission_bps + BPS_DENOMINATOR // 2) // BPS_DENOMINATOR


def price_order(
    lines: Sequence[PricedLine], delivery_fee_paise: int = 0, discount_paise: int = 0
) -> OrderTotals:
    """Totals for the lines of ONE vendor's order."""
    if not lines:
        raise PricingError("an order needs at least one line")
    if len({line.vendor_id for line in lines}) != 1:
        raise PricingError("one order holds one vendor's lines; split the cart first")
    rates = {line.commission_bps for line in lines}
    if len(rates) != 1:
        raise PricingError("the lines of one vendor carry different commission rates")
    if delivery_fee_paise < 0 or discount_paise < 0:
        raise PricingError("delivery fee and discount cannot be negative")

    subtotal = sum(line_total(line.unit_price_paise, line.quantity) for line in lines)
    total = subtotal + delivery_fee_paise - discount_paise
    if total < 0:
        raise PricingError("the discount is larger than the order")
    (bps,) = rates
    commission = commission_paise(subtotal, bps)
    return OrderTotals(
        subtotal_paise=subtotal,
        delivery_fee_paise=delivery_fee_paise,
        discount_paise=discount_paise,
        total_paise=total,
        commission_bps=bps,
        commission_paise=commission,
        vendor_net_paise=subtotal - commission,
    )


def split_by_vendor(lines: Sequence[PricedLine]) -> list[list[PricedLine]]:
    """One group per vendor, vendors in the order they first appear, lines in their order."""
    groups: dict[str, list[PricedLine]] = {}
    for line in lines:
        groups.setdefault(line.vendor_id, []).append(line)
    return list(groups.values())
