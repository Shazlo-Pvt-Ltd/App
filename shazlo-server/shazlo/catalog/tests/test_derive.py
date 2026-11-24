import pytest

from shazlo.catalog.derive import FALLBACK_SLUG, MAX_SLUG, category_slug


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
