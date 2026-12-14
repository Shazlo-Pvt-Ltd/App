"""Pure: what rating a product shows, from the sum and count of its approved reviews."""

import pytest

from shazlo.catalog.ratings import MIN_REVIEWS_SHOWN, shown_rating


def test_no_average_is_shown_below_three_reviews() -> None:
    assert MIN_REVIEWS_SHOWN == 3
    assert shown_rating(0, 0) is None
    assert shown_rating(5, 1) is None
    assert shown_rating(9, 2) is None


def test_from_three_reviews_the_average_and_the_count_are_shown() -> None:
    rating = shown_rating(12, 3)
    assert rating is not None
    assert (rating.average, rating.count) == (4.0, 3)


@pytest.mark.parametrize(
    ("total", "count", "average"),
    [
        (13, 3, 4.3),  # 4.333...
        (14, 3, 4.7),  # 4.666...
        (17, 4, 4.3),  # 4.25 rounds half up, not to even
        (23, 5, 4.6),
        (5, 5, 1.0),
        (25, 5, 5.0),
    ],
)
def test_the_average_has_one_decimal_rounded_half_up(
    total: int, count: int, average: float
) -> None:
    rating = shown_rating(total, count)
    assert rating is not None
    assert rating.average == average


def test_a_sum_that_cannot_come_from_ratings_of_1_to_5_is_refused() -> None:
    """The read table is kept by the reviews app; numbers like these mean it has a bug."""
    with pytest.raises(ValueError):
        shown_rating(2, 3)
    with pytest.raises(ValueError):
        shown_rating(16, 3)
    with pytest.raises(ValueError):
        shown_rating(3, -1)
