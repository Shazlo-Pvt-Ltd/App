import pytest

from shazlo.orders.numbers import order_number


def test_the_number_has_a_prefix_the_year_and_six_digits() -> None:
    assert order_number(2026, 123) == "SHZ-2026-000123"
    assert order_number(2026, 1) == "SHZ-2026-000001"


def test_a_big_sequence_just_gets_longer() -> None:
    assert order_number(2027, 1234567) == "SHZ-2027-1234567"


@pytest.mark.parametrize(("year", "sequence"), [(1999, 1), (10000, 1), (2026, 0), (2026, -5)])
def test_nonsense_is_refused(year: int, sequence: int) -> None:
    with pytest.raises(ValueError):
        order_number(year, sequence)
