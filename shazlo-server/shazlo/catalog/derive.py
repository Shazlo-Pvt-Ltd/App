"""Values the catalog works out from what the vendor portal sends. Pure: no Django.

The vendor portal sends categories as free text (their contract, question 3: "the central app
maps them to its own category list"). The feed groups and filters by a category id, so the text
becomes a stable slug: the same words always give the same slug, whatever their letter case or
spacing.
"""

import unicodedata

MAX_SLUG = 80  # CatalogItem.category_slug holds this many characters
FALLBACK_SLUG = "other"
# Letters, digits and combining marks are kept. The marks matter: in Gujarati and Devanagari the
# vowel signs and the virama are marks, and dropping them would break a word into pieces.
_KEPT = ("L", "N", "M")


def category_slug(category: str) -> str:
    """`"Co-ords & Sets"` becomes `"co-ords-sets"`. Words in any script are kept whole, so a
    category written in Gujarati or Hindi keeps its own slug; text with no letters or digits at all
    becomes `"other"`."""
    characters = (
        character if unicodedata.category(character)[0] in _KEPT else " "
        for character in category.casefold()
    )
    slug = "-".join("".join(characters).split())
    return slug[:MAX_SLUG].rstrip("-") or FALLBACK_SLUG
