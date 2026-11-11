"""Pure: stock arithmetic for one variant, and the all-or-nothing check for an order.

A variant has `on_hand` (units on the shelf) and `reserved` (units promised to orders that have
not shipped). What a new buyer can still get is `available = on_hand - reserved`.

    reserve   an order is placed         reserved += n          (needs n <= available)
    release   cancelled, expired         reserved -= n
    commit    shipped                    reserved -= n, on_hand -= n
    restock   a return is accepted back  on_hand  += n

The invariant 0 <= reserved <= on_hand holds after every operation; a call that would break it
raises instead of returning a bad number. The database enforces the same rule with a CHECK
constraint, so this module and the table cannot drift apart without a test failing.
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass


class StockError(ValueError):
    """The operation would break the stock invariant (a bug in the caller, not a shortage)."""


class InsufficientStock(StockError):
    """Not enough available to reserve."""

    def __init__(self, wanted: int, available: int) -> None:
        super().__init__(f"wanted {wanted}, only {available} available")
        self.wanted, self.available = wanted, available


@dataclass(frozen=True)
class Stock:
    on_hand: int
    reserved: int = 0

    def __post_init__(self) -> None:
        if self.on_hand < 0 or self.reserved < 0:
            raise StockError("stock cannot be negative")
        if self.reserved > self.on_hand:
            raise StockError("more is reserved than is on hand")

    @property
    def available(self) -> int:
        return self.on_hand - self.reserved


def _positive(quantity: int) -> None:
    if quantity < 1:
        raise StockError("quantity must be at least 1")


def reserve(stock: Stock, quantity: int) -> Stock:
    _positive(quantity)
    if quantity > stock.available:
        raise InsufficientStock(quantity, stock.available)
    return Stock(stock.on_hand, stock.reserved + quantity)


def release(stock: Stock, quantity: int) -> Stock:
    _positive(quantity)
    if quantity > stock.reserved:
        raise StockError("releasing more than is reserved")
    return Stock(stock.on_hand, stock.reserved - quantity)


def commit(stock: Stock, quantity: int) -> Stock:
    """The goods left with the courier: they are no longer on hand, nor reserved."""
    _positive(quantity)
    if quantity > stock.reserved:
        raise StockError("committing more than is reserved")
    return Stock(stock.on_hand - quantity, stock.reserved - quantity)


def restock(stock: Stock, quantity: int) -> Stock:
    _positive(quantity)
    return Stock(stock.on_hand + quantity, stock.reserved)


def set_on_hand(stock: Stock, on_hand: int) -> Stock:
    """The vendor counts the shelf. Never below what is already promised to orders."""
    if on_hand < stock.reserved:
        raise StockError("on_hand cannot drop below what is reserved")
    return Stock(on_hand, stock.reserved)


@dataclass(frozen=True)
class Shortfall:
    variant_id: str
    wanted: int
    available: int


def lock_order(variant_ids: Iterable[str]) -> list[str]:
    """The order in which to lock the variants' stock rows: ascending, each once.

    Every order locks in this order, so two orders that share variants queue behind each other
    and cannot deadlock. Pass canonical lowercase UUID strings (str(uuid)): they sort exactly as
    Postgres sorts the uuid type.
    """
    return sorted(set(variant_ids))


def shortfalls(stocks: Mapping[str, Stock], wanted: Mapping[str, int]) -> list[Shortfall]:
    """The variants that cannot be fully served, or an empty list if the order can go ahead.

    A variant with no stock row counts as having none. The whole order is refused if any
    line is short: stock is reserved for all of it or for none of it.
    """
    short: list[Shortfall] = []
    for variant_id in lock_order(wanted):
        quantity = wanted[variant_id]
        _positive(quantity)
        stock = stocks.get(variant_id)
        available = stock.available if stock is not None else 0
        if quantity > available:
            short.append(Shortfall(variant_id, quantity, available))
    return short
