"""Pure: the order number a customer reads out, like SHZ-2026-000123."""

PREFIX = "SHZ"
WIDTH = 6


def order_number(year: int, sequence: int) -> str:
    """`sequence` comes from a database sequence, so it is unique; the year is only for people."""
    if not 2000 <= year <= 9999:
        raise ValueError("year out of range")
    if sequence < 1:
        raise ValueError("sequence starts at 1")
    return f"{PREFIX}-{year}-{sequence:0{WIDTH}d}"
