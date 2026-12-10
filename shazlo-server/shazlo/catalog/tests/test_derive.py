import pytest

from shazlo.catalog.derive import (
    FALLBACK_SLUG,
    MAX_SLUG,
    category_slug,
    color_families,
    max_discount_bps,
)


@pytest.mark.parametrize(
    ("category", "slug"),
    [
        ("Kurtas", "kurtas"),
        ("Co-ords & Sets", "co-ords-sets"),
        ("  T-Shirts  ", "t-shirts"),
        ("jeans", "jeans"),
        ("JEANS", "jeans"),
        ("Night_wear", "night-wear"),
        ("કુર્તા", "કુર્તા"),  # Gujarati: vowel signs and the virama stay with their letters
        ("साड़ी Sets", "साड़ी-sets"),  # Devanagari, with its nukta, next to Latin
        ("!!!", FALLBACK_SLUG),
        ("", FALLBACK_SLUG),
    ],
)
def test_a_category_becomes_a_stable_slug(category: str, slug: str) -> None:
    assert category_slug(category) == slug


def test_the_same_words_give_the_same_slug_whatever_the_case_or_spacing() -> None:
    assert category_slug("Party  Wear") == category_slug("party wear") == "party-wear"


def test_a_long_category_is_cut_to_the_column_without_a_trailing_dash() -> None:
    slug = category_slug("a" * (MAX_SLUG - 1) + " b")
    assert len(slug) <= MAX_SLUG
    assert not slug.endswith("-")


# --- discount -----------------------------------------------------------------------------


def size(price: int, mrp: int) -> dict[str, int]:
    return {"price_paise": price, "mrp_paise": mrp}


def test_the_discount_is_the_biggest_saving_any_size_offers() -> None:
    assert max_discount_bps([size(80000, 100000), size(75000, 100000)]) == 2500


def test_a_discount_is_rounded_down_so_a_filter_never_overstates_it() -> None:
    assert max_discount_bps([size(66667, 100000)]) == 3333  # 33.333% off


@pytest.mark.parametrize(
    "variants",
    [[], [size(100000, 100000)], [size(100000, 0)], [{"price_paise": "1", "mrp_paise": 2}]],
)
def test_nothing_reduced_or_unreadable_is_no_discount(variants: list[dict[str, object]]) -> None:
    assert max_discount_bps(variants) == 0


# --- colour families ------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("colors", "families"),
    [
        (["Navy Blue"], ["blue"]),
        (["Indigo"], ["blue"]),
        (["Off-White"], ["white"]),
        (["Black & White"], ["black", "white"]),
        (["Multi-colour"], ["multicolour"]),
        (["OLIVE"], ["green"]),
        (["Cream", "Charcoal Grey"], ["beige", "grey"]),
        (["Maroon"], []),  # not one of the design's families
        ([], []),
    ],
)
def test_a_colour_belongs_to_the_families_its_words_name(
    colors: list[str], families: list[str]
) -> None:
    assert color_families(colors) == families


def test_families_come_in_the_designs_order_whatever_the_order_of_the_sizes() -> None:
    assert color_families(["Pink", "Black"]) == ["black", "pink"]
