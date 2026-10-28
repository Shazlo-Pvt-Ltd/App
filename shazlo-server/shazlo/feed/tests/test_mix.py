"""The 7 + 3 slate and the cold-start fallback: pure functions, no database."""

import random

from shazlo.feed.mix import Candidate, build_slate, cold_start_slate


def items(category: str, count: int, start: int = 0) -> list[Candidate]:
    return [Candidate(f"{category}{i}", category) for i in range(start, start + count)]


def seeded(seed: int) -> random.Random:
    return random.Random(seed)  # noqa: S311 - a fixed seed is the point, not security


def ids(slate: list[Candidate]) -> list[str]:
    return [c.product_id for c in slate]


def test_a_full_slate_is_seven_from_the_strongest_category_and_three_from_others() -> None:
    ranked = items("kurta", 10) + items("saree", 5) + items("top", 5)
    slate = build_slate(ranked)
    assert len(slate) == 10
    assert sum(c.category == "kurta" for c in slate) == 7
    assert {c.category for c in slate if c.category != "kurta"} == {"saree", "top"}


def test_the_strongest_category_is_the_best_ranked_ones() -> None:
    ranked = [Candidate("s0", "saree")] + items("kurta", 9) + items("saree", 6, start=1)
    slate = build_slate(ranked)
    assert sum(c.category == "saree" for c in slate) == 7


def test_inside_each_group_better_ranked_comes_first() -> None:
    ranked = items("kurta", 10) + items("saree", 3)
    slate = build_slate(ranked)
    assert [c.product_id for c in slate if c.category == "kurta"] == [f"kurta{i}" for i in range(7)]


def test_extras_are_spread_through_the_slate_not_left_to_the_end() -> None:
    ranked = items("kurta", 10) + items("saree", 3)
    slate = build_slate(ranked)
    assert [c.category == "saree" for c in slate] == [
        False, False, True, False, False, True, False, False, True, False,
    ]  # fmt: skip


def test_the_extras_are_varied_before_a_category_repeats() -> None:
    ranked = items("kurta", 10) + items("saree", 5) + items("top", 5) + items("dress", 5)
    others = [c.category for c in build_slate(ranked) if c.category != "kurta"]
    assert sorted(others) == ["dress", "saree", "top"]


def test_too_few_other_categories_leaves_more_room_for_the_main_one() -> None:
    slate = build_slate(items("kurta", 12) + items("saree", 1))
    assert len(slate) == 10
    assert sum(c.category == "kurta" for c in slate) == 9


def test_too_few_main_items_lets_others_fill_the_slate() -> None:
    slate = build_slate(items("kurta", 2) + items("saree", 8))
    assert len(slate) == 10
    assert sum(c.category == "kurta" for c in slate) == 2


def test_a_short_catalog_gives_a_short_slate_without_repeats() -> None:
    slate = build_slate(items("kurta", 2) + items("saree", 1))
    assert sorted(ids(slate)) == ["kurta0", "kurta1", "saree0"]


def test_nothing_ranked_means_an_empty_slate() -> None:
    assert build_slate([]) == []
    assert build_slate(items("kurta", 3), size=0) == []


def test_the_size_can_be_changed() -> None:
    assert len(build_slate(items("kurta", 20) + items("saree", 20), size=4, main_share=3)) == 4


def test_cold_start_is_varied_and_repeatable_for_the_same_seed() -> None:
    pool = items("kurta", 10) + items("saree", 10) + items("top", 10)
    first = cold_start_slate(pool, seeded(7))
    again = cold_start_slate(pool, seeded(7))
    assert ids(first) == ids(again)
    assert len(first) == 10
    assert len(set(ids(first))) == 10
    assert {c.category for c in first} == {"kurta", "saree", "top"}


def test_cold_start_with_few_candidates_returns_them_all() -> None:
    pool = items("kurta", 2)
    assert sorted(ids(cold_start_slate(pool, seeded(1)))) == ["kurta0", "kurta1"]
    assert cold_start_slate([], seeded(1)) == []
