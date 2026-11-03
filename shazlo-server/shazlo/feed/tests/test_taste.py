"""Taste maths: pure functions, no database."""

import math

import pytest

from shazlo.feed.taste import (
    ACTION_WEIGHTS,
    ETA_FLOOR,
    ETA_START,
    centered,
    cosine,
    learning_rate,
    normalize,
    taste_update,
)

X = (1.0, 0.0, 0.0)
Y = (0.0, 1.0, 0.0)


def length(vector: tuple[float, ...]) -> float:
    return math.sqrt(sum(v * v for v in vector))


def test_the_learning_rate_starts_high_shrinks_and_has_a_floor() -> None:
    assert learning_rate(0) == ETA_START
    assert learning_rate(10) == pytest.approx(ETA_START / 2)
    assert learning_rate(0) > learning_rate(5) > learning_rate(50)
    assert learning_rate(1_000_000) == ETA_FLOOR


def test_normalize_gives_unit_length_and_refuses_a_zero_vector() -> None:
    assert normalize((3.0, 4.0)) == pytest.approx((0.6, 0.8))
    assert normalize((0.0, 0.0)) is None


def test_cosine_is_one_for_same_zero_for_unrelated_minus_one_for_opposite() -> None:
    assert cosine(X, (2.0, 0.0, 0.0)) == pytest.approx(1.0)
    assert cosine(X, Y) == pytest.approx(0.0)
    assert cosine(X, (-1.0, 0.0, 0.0)) == pytest.approx(-1.0)
    assert cosine(X, (0.0, 0.0, 0.0)) == 0.0


def test_vectors_of_different_length_are_refused() -> None:
    with pytest.raises(ValueError):
        cosine(X, (1.0, 0.0))
    with pytest.raises(ValueError):
        taste_update(X, (1.0, 0.0), "like", 0)
    with pytest.raises(ValueError):
        centered(X, (1.0, 0.0))


def test_centering_removes_what_every_product_has_in_common() -> None:
    mean = (1.0, 1.0, 0.0)
    assert centered((1.0, 3.0, 0.0), mean) == pytest.approx((0.0, 1.0, 0.0))
    assert centered(mean, mean) is None  # exactly average: no direction


def test_a_like_moves_taste_towards_the_product() -> None:
    after = taste_update(X, Y, "like", 0)
    assert after is not None
    assert length(after) == pytest.approx(1.0)
    assert cosine(after, Y) > cosine(X, Y)


def test_a_dislike_moves_taste_away_from_the_product() -> None:
    start = normalize((1.0, 1.0, 0.0))
    assert start is not None
    after = taste_update(start, Y, "dislike", 0)
    assert after is not None
    assert cosine(after, Y) < cosine(start, Y)


def test_stronger_actions_pull_harder() -> None:
    like = taste_update(X, Y, "like", 20)
    order = taste_update(X, Y, "order", 20)
    assert like is not None and order is not None
    assert cosine(order, Y) > cosine(like, Y)
    assert ACTION_WEIGHTS["order"] > ACTION_WEIGHTS["cart"] > ACTION_WEIGHTS["save"]


def test_later_swipes_move_taste_less_than_early_ones() -> None:
    early = taste_update(X, Y, "like", 0)
    late = taste_update(X, Y, "like", 200)
    assert early is not None and late is not None
    assert cosine(early, X) < cosine(late, X)


def test_golden_first_update() -> None:
    # taste X, like Y, first update: eta 0.5, so (1, 0.5, 0) normalised
    assert taste_update(X, Y, "like", 0) == pytest.approx((0.894427191, 0.447213595, 0.0))


def test_a_new_person_starts_from_their_first_like() -> None:
    after = taste_update(None, Y, "like", 0)
    assert after == pytest.approx(Y)


def test_a_first_dislike_tells_us_nothing_to_aim_at() -> None:
    assert taste_update(None, Y, "dislike", 0) is None


def test_an_unknown_action_changes_nothing() -> None:
    assert taste_update(X, Y, "teleport", 0) == X
    assert taste_update(None, Y, "teleport", 0) is None


def test_a_product_with_no_direction_changes_nothing() -> None:
    assert taste_update(X, (0.0, 0.0, 0.0), "like", 0) == X


def test_cancelling_out_keeps_the_old_taste() -> None:
    # first update: eta 0.5 times weight -2 is -1, so X + (-1)X is nothing
    assert taste_update(X, X, "dislike", 0) == X
