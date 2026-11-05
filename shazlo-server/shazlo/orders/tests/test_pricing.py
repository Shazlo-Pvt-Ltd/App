"""Order money: pure maths in whole paise."""

import random
from collections.abc import Callable
from typing import Any

import pytest

from shazlo.orders.pricing import (
    OrderTotals,
    PricedLine,
    PricingError,
    commission_paise,
    line_total,
    price_order,
    split_by_vendor,
)


def line(
    price: int, qty: int = 1, vendor: str = "v1", bps: int = 1500, variant: str = "a"
) -> PricedLine:
    return PricedLine(vendor, variant, price, qty, bps)


def test_a_line_is_price_times_quantity() -> None:
    assert line_total(79900, 2) == 159800


def test_golden_order_two_kurtas_at_15_percent() -> None:
    # 2 x Rs 799 = Rs 1598.00; 15% = Rs 239.70; the vendor keeps Rs 1358.30.
    assert price_order([line(79900, 2)]) == OrderTotals(
        subtotal_paise=159800,
        delivery_fee_paise=0,
        discount_paise=0,
        total_paise=159800,
        commission_bps=1500,
        commission_paise=23970,
        vendor_net_paise=135830,
    )


def test_golden_order_with_two_lines_and_a_delivery_fee() -> None:
    # Rs 799 x 1 + Rs 499 x 2 = Rs 1797.00, plus Rs 49 delivery = Rs 1846.00.
    totals = price_order(
        [line(79900, 1, variant="a"), line(49900, 2, variant="b")], delivery_fee_paise=4900
    )
    assert totals.subtotal_paise == 179700
    assert totals.total_paise == 184600
    assert totals.commission_paise == 26955  # 15% of the goods only, not of the delivery fee
    assert totals.vendor_net_paise == 152745


def test_a_discount_comes_off_the_total_but_not_off_the_commission_base() -> None:
    totals = price_order([line(100000)], discount_paise=10000)
    assert totals.total_paise == 90000
    assert totals.commission_paise == 15000
    assert totals.vendor_net_paise == 85000


@pytest.mark.parametrize(
    ("subtotal", "bps", "expected"),
    [
        (100003, 1500, 15000),  # 15000.45 rounds down
        (100004, 1500, 15001),  # 15000.60 rounds up
        (5, 1000, 1),  # exactly 0.5 rounds up
        (4, 1000, 0),  # 0.4
        (15, 1000, 2),  # 1.5 rounds up
        (0, 1500, 0),
        (123456, 0, 0),
        (123456, 10000, 123456),
    ],
)
def test_commission_rounds_half_up_to_the_paisa(subtotal: int, bps: int, expected: int) -> None:
    assert commission_paise(subtotal, bps) == expected


def test_commission_is_taken_once_on_the_order_not_per_line() -> None:
    # Three lines of 5 paise at 10%: taken line by line each is 0.5, which rounds up to 1 paisa
    # (3 in all). On the order, 15 paise at 10% is 1.5, which rounds to 2.
    lines = [line(5, variant=v, bps=1000) for v in "abc"]
    assert price_order(lines).commission_paise == 2


def test_the_vendors_share_and_the_commission_always_add_up_to_the_goods() -> None:
    rng = random.Random(11)  # noqa: S311 - repeatable test data
    for _ in range(2000):
        bps = rng.randrange(0, 10001)
        lines = [
            line(rng.randrange(0, 500000), rng.randrange(1, 6), variant=str(i), bps=bps)
            for i in range(rng.randrange(1, 5))
        ]
        fee, discount = rng.randrange(0, 20000), rng.randrange(0, 5000)
        totals = price_order(lines, fee, discount)
        assert totals.commission_paise + totals.vendor_net_paise == totals.subtotal_paise
        assert 0 <= totals.commission_paise <= totals.subtotal_paise
        assert totals.total_paise == totals.subtotal_paise + fee - discount
        assert totals.total_paise >= 0


def test_a_bigger_order_never_pays_less_commission() -> None:
    previous = -1
    for subtotal in range(0, 200000, 137):
        current = commission_paise(subtotal, 1250)
        assert current >= previous
        previous = current


NONSENSE: list[Callable[[], Any]] = [
    lambda: line_total(-1, 1),
    lambda: line_total(100, 0),
    lambda: commission_paise(-1, 1500),
    lambda: commission_paise(100, 10001),
    lambda: commission_paise(100, -1),
    lambda: price_order([]),
    lambda: price_order([line(100, vendor="v1"), line(100, vendor="v2")]),
    lambda: price_order([line(100, bps=1500, variant="a"), line(100, bps=1000, variant="b")]),
    lambda: price_order([line(100)], delivery_fee_paise=-1),
    lambda: price_order([line(100)], discount_paise=-1),
    lambda: price_order([line(100)], discount_paise=101),
]


@pytest.mark.parametrize("bad", NONSENSE)
def test_nonsense_numbers_are_refused(bad: Callable[[], Any]) -> None:
    with pytest.raises(PricingError):
        bad()


def test_a_cart_is_split_into_one_group_per_vendor_in_first_seen_order() -> None:
    cart = [
        line(1, vendor="b", variant="1"),
        line(2, vendor="a", variant="2"),
        line(3, vendor="b", variant="3"),
    ]
    groups = split_by_vendor(cart)
    assert [[x.variant_id for x in g] for g in groups] == [["1", "3"], ["2"]]
    assert split_by_vendor([]) == []
