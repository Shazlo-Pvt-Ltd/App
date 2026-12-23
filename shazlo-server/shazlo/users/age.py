"""Who is old enough to sign up. Pure: no Django, so the rule is tested on its own.

Sign-up asks for the year of birth only (less personal data than a full date). With only the
year, someone born in `year` is between `current_year - year - 1` and `current_year - year`
years old. To keep everyone under the minimum out, the rule uses the younger end of that range,
so a person who turns 13 later this year is asked to wait until January.
"""

MINIMUM_AGE_YEARS = 13
EARLIEST_BIRTH_YEAR = 1900


def birth_year_is_plausible(birth_year: int, current_year: int) -> bool:
    """A year someone alive could have been born in: not in the future, not before 1900."""
    return EARLIEST_BIRTH_YEAR <= birth_year <= current_year


def old_enough(birth_year: int, current_year: int) -> bool:
    """True when the person is at least MINIMUM_AGE_YEARS old on every day of this year."""
    youngest_possible_age = current_year - birth_year - 1
    return youngest_possible_age >= MINIMUM_AGE_YEARS
