"""Pure: the rating a product shows, from its approved reviews (B23, docs/b23-reviews-plan.md).

A product shows an average only once it has MIN_REVIEWS_SHOWN approved reviews, so one or two
reviews never become "the rating". The average has one decimal, rounded half up (4.25 shows
4.3), computed in whole numbers so no float rounding can change it.
"""

from dataclasses import dataclass

MIN_REVIEWS_SHOWN = 3
LOWEST, HIGHEST = 1, 5  # the stars a review can give


@dataclass(frozen=True)
class ShownRating:
    average: float
    count: int


def shown_rating(total: int, count: int) -> ShownRating | None:
    """`total` is the sum of the approved ratings and `count` how many there are."""
    if count < 0 or not LOWEST * count <= total <= HIGHEST * count:
        raise ValueError(f"{total} cannot be the sum of {count} ratings of 1 to 5")
    if count < MIN_REVIEWS_SHOWN:
        return None
    tenths = (total * 10 * 2 + count) // (count * 2)  # total / count in tenths, half up
    return ShownRating(average=tenths / 10, count=count)
