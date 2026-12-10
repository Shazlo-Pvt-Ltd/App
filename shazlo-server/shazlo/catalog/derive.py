"""Values the catalog works out from what the vendor portal sends. Pure: no Django.

The vendor portal sends categories as free text (their contract, question 3: "the central app
maps them to its own category list"). The feed groups and filters by a category id, so the text
becomes a stable slug: the same words always give the same slug, whatever their letter case or
spacing.
"""

import re
import unicodedata
import uuid
from collections.abc import Iterable, Mapping
from typing import Any

MAX_SLUG = 80  # CatalogItem.category_slug holds this many characters
BPS = 10_000  # basis points in a whole: 2500 is 25%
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


def max_discount_bps(variants: Iterable[Mapping[str, Any]]) -> int:
    """The biggest saving any size offers, in basis points of its MRP, rounded down (so a filter
    for "25% off or more" never shows something that is 24.9% off). 0 when nothing is reduced."""
    best = 0
    for variant in variants:
        mrp, price = variant.get("mrp_paise"), variant.get("price_paise")
        if isinstance(mrp, int) and isinstance(price, int) and 0 < price < mrp:
            best = max(best, (mrp - price) * BPS // mrp)
    return best


# The colour families the app filters by (the design's list). A vendor's colour is free text, so it
# is matched by its words. A colour none of these words names (red, maroon, mustard, brown,
# purple...) belongs to no family and is not matched by any colour filter: the list needs the
# product owner's confirmation before more families are added.
COLOR_FAMILIES: Mapping[str, frozenset[str]] = {
    "black": frozenset({"black", "jet", "onyx"}),
    "white": frozenset({"white", "ivory", "snow"}),
    "blue": frozenset({"blue", "navy", "indigo", "denim", "teal", "cobalt", "azure", "sky"}),
    "beige": frozenset({"beige", "cream", "khaki", "tan", "camel", "nude", "sand", "ecru"}),
    "grey": frozenset({"grey", "gray", "charcoal", "ash", "silver", "slate"}),
    "green": frozenset({"green", "olive", "mint", "sage", "emerald", "lime", "bottle"}),
    "pink": frozenset({"pink", "rose", "blush", "fuchsia", "magenta", "peach"}),
    "multicolour": frozenset({"multi", "multicolour", "multicolor", "multicoloured"}),
}
_WORDS = re.compile(r"[a-z]+")


def color_families(colors: Iterable[str]) -> list[str]:
    """The families these colours belong to, in the design's order. "Navy Blue" is blue,
    "Off-White" is white, "Black & White" is both, "Multi-colour" is multicolour."""
    words = {word for color in colors for word in _WORDS.findall(color.casefold())}
    return [family for family, names in COLOR_FAMILIES.items() if words & names]


MAX_SHARE_SLUG = 60
SHARE_SLUG_FALLBACK = "product"
# Between the readable words and the id. A slug never contains it (its words are joined by single
# hyphens), so the id is always what follows the last one.
SHARE_ID_SEPARATOR = "--"


def share_slug(title: str) -> str:
    """The readable part of a product's web link: `"Block-Print Kurta (Blue)"` becomes
    `"block-print-kurta-blue"`. Plain ASCII, because links are pasted into chats that may not
    keep anything else intact: accents are dropped (`"Café"` becomes `"cafe"`), and a title in
    another script gives `"product"`. Only the id after it finds the product."""
    ascii_title = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode()
    words = "".join(c if c.isalnum() else " " for c in ascii_title.lower()).split()
    return "-".join(words)[:MAX_SHARE_SLUG].rstrip("-") or SHARE_SLUG_FALLBACK


def product_share_path(title: str, product_id: uuid.UUID) -> str:
    """The path of a product's web link: `/p/block-print-kurta--<id>`."""
    return f"/p/{share_slug(title)}{SHARE_ID_SEPARATOR}{product_id}"
