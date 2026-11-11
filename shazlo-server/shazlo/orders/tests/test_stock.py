"""Stock arithmetic: pure maths and the all-or-nothing check."""

import itertools
import random
from collections.abc import Callable

import pytest

from shazlo.orders.stock import (
    InsufficientStock,
    Shortfall,
    Stock,
    StockError,
    commit,
    lock_order,
    release,
    reserve,
    restock,
    set_on_hand,
    shortfalls,
)


def test_available_is_what_is_on_hand_minus_what_is_reserved() -> None:
    assert Stock(10, 3).available == 7
    assert Stock(5).available == 5


@pytest.mark.parametrize("args", [(-1, 0), (0, -1), (2, 3)])
def test_a_stock_that_breaks_the_invariant_cannot_exist(args: tuple[int, int]) -> None:
    with pytest.raises(StockError):
        Stock(*args)


def test_golden_life_of_a_unit() -> None:
    stock = Stock(on_hand=3)
    stock = reserve(stock, 2)  # an order for two
    assert stock == Stock(3, 2)
    assert stock.available == 1
    stock = commit(stock, 2)  # shipped
    assert stock == Stock(1, 0)
    stock = restock(stock, 1)  # one comes back
    assert stock == Stock(2, 0)


def test_cancelling_gives_the_units_back_to_the_shelf() -> None:
    assert release(Stock(5, 4), 4) == Stock(5, 0)


def test_the_last_unit_can_be_reserved_once_and_only_once() -> None:
    stock = reserve(Stock(1), 1)
    with pytest.raises(InsufficientStock) as caught:
        reserve(stock, 1)
    assert (caught.value.wanted, caught.value.available) == (1, 0)


def test_reserving_more_than_available_is_refused_and_changes_nothing() -> None:
    stock = Stock(5, 3)
    with pytest.raises(InsufficientStock):
        reserve(stock, 3)
    assert stock == Stock(5, 3)  # frozen: the original is untouched


OPERATIONS: list[Callable[[Stock, int], Stock]] = [reserve, release, commit, restock]


@pytest.mark.parametrize("operation", OPERATIONS)
@pytest.mark.parametrize("quantity", [0, -1])
def test_quantities_must_be_positive(
    operation: Callable[[Stock, int], Stock], quantity: int
) -> None:
    with pytest.raises(StockError):
        operation(Stock(5, 2), quantity)


def test_you_cannot_release_or_commit_more_than_is_reserved() -> None:
    with pytest.raises(StockError):
        release(Stock(5, 1), 2)
    with pytest.raises(StockError):
        commit(Stock(5, 1), 2)


def test_the_vendor_cannot_count_the_shelf_below_what_is_promised() -> None:
    assert set_on_hand(Stock(10, 4), 4) == Stock(4, 4)
    assert set_on_hand(Stock(10, 4), 50) == Stock(50, 4)
    with pytest.raises(StockError):
        set_on_hand(Stock(10, 4), 3)


def test_whatever_happens_the_invariant_holds_and_units_are_conserved() -> None:
    rng = random.Random(5)  # noqa: S311 - repeatable test data
    for _ in range(300):
        start = rng.randrange(0, 20)
        stock = Stock(start)
        shipped = returned = 0
        for _ in range(60):
            op, qty = rng.choice(["reserve", "release", "commit", "restock"]), rng.randrange(1, 5)
            before = stock
            try:
                if op == "reserve":
                    stock = reserve(stock, qty)
                elif op == "release":
                    stock = release(stock, qty)
                elif op == "commit":
                    stock = commit(stock, qty)
                    shipped += qty
                else:
                    stock = restock(stock, qty)
                    returned += qty
            except StockError:
                assert stock == before  # a refused operation changes nothing
            assert 0 <= stock.reserved <= stock.on_hand
        # The shelf holds what it started with, minus what went out, plus what came back.
        assert stock.on_hand == start - shipped + returned


def test_the_lock_order_is_ascending_unique_and_the_same_whatever_the_input_order() -> None:
    ids = ["c0000000", "a0000000", "b0000000", "a0000000"]
    expected = ["a0000000", "b0000000", "c0000000"]
    for permutation in itertools.permutations(ids):
        assert lock_order(permutation) == expected


def test_an_order_that_can_be_served_has_no_shortfalls() -> None:
    stocks = {"a": Stock(5, 1), "b": Stock(2)}
    assert shortfalls(stocks, {"a": 4, "b": 2}) == []


def test_every_short_line_is_reported_with_what_is_left_in_id_order() -> None:
    stocks = {"b": Stock(5, 4), "a": Stock(1)}
    assert shortfalls(stocks, {"b": 3, "a": 2, "c": 1}) == [
        Shortfall("a", 2, 1),
        Shortfall("b", 3, 1),
        Shortfall("c", 1, 0),  # no stock row at all counts as none
    ]


def test_one_short_line_refuses_the_whole_order() -> None:
    stocks = {"a": Stock(10), "b": Stock(0)}
    assert [s.variant_id for s in shortfalls(stocks, {"a": 1, "b": 1})] == ["b"]


def test_a_nonsense_quantity_in_an_order_is_an_error_not_a_shortfall() -> None:
    with pytest.raises(StockError):
        shortfalls({"a": Stock(5)}, {"a": 0})
