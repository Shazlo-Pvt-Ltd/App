import pytest

from shazlo.users.age import MINIMUM_AGE_YEARS, birth_year_is_plausible, old_enough

THIS_YEAR = 2026


@pytest.mark.parametrize(
    ("birth_year", "allowed"),
    [
        (2012, True),  # 13 or 14 this year: 13 on every day of it
        (2013, False),  # 12 or 13 this year: may still be 12, so not yet
        (2014, False),
        (1990, True),
    ],
)
def test_only_people_who_are_13_on_every_day_of_this_year_are_old_enough(
    birth_year: int, allowed: bool
) -> None:
    assert old_enough(birth_year, THIS_YEAR) is allowed


def test_the_minimum_is_13_years() -> None:
    assert MINIMUM_AGE_YEARS == 13


def test_someone_refused_this_year_is_old_enough_next_january() -> None:
    assert old_enough(2013, THIS_YEAR) is False
    assert old_enough(2013, THIS_YEAR + 1) is True


@pytest.mark.parametrize(
    ("birth_year", "plausible"),
    [(1900, True), (1899, False), (THIS_YEAR, True), (THIS_YEAR + 1, False)],
)
def test_a_birth_year_must_be_between_1900_and_this_year(birth_year: int, plausible: bool) -> None:
    assert birth_year_is_plausible(birth_year, THIS_YEAR) is plausible
