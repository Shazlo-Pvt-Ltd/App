"""One item of the old backend (its table api_item) to one product in Core.

The old catalog was scraped from shops' sites, so every item only links out to its shop
(docs/04b-database-notes.md section 4). The rows were written by a script from CSV files, which is
why "nan" (an empty cell, as text), addresses without "https:" and M&S links without the shop's
name are in them. Nothing is guessed: an item that cannot be shown properly is left out with a
reason, and what was changed or missing on the others is noted.

No database here: import_legacy_items (the command) reads and writes.
"""

import json
import re
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, NamedTuple
from urllib.parse import urlsplit

from pydantic import TypeAdapter, ValidationError

from shazlo.catalog.derive import category_slug
from shazlo.catalog.events import HttpsUrl
from shazlo.catalog.models import CatalogItem
from shazlo.core.storable import INT4_MAX
from shazlo.integrations.modal import EmbeddingUnavailable, vector_from

# The numbers in "₹ 5,950.00", "RS. 5,900.00", "₹1,999INR", "₹2 999" and "20% off ₹999".
_NUMBER = re.compile(
    r"(?P<currency>₹|\brs\.?|\binr)?\s*"
    r"(?P<amount>(?:[0-9]{1,2}(?:\s[0-9]{2})*\s[0-9]{3}(?![0-9,]|\s*%)|[0-9][0-9,]*)(?:\.[0-9]+)?)"
    r"(?P<percent>\s*%)?",
    re.IGNORECASE,
)
_GENDERS = {"": "women", "women": "women", "men": "men", "unisex": "unisex"}
_EMPTY = {"nan", "none", "null"}  # what an empty cell became
_MAX_URL = 500
_url = TypeAdapter(HttpsUrl)


class LeftOut(Exception):
    """This item is not imported. The text is the reason."""


class OldItem(NamedTuple):
    """The columns of api_item that are used, in the order the command reads them."""

    item_id: uuid.UUID
    title: str
    store: str
    price: str | None  # as shown: "₹2,999.00"
    price_value: float | None  # in rupees, added later and not always filled in
    gender: str | None
    image_url: str
    images: Any
    product_link: str | None
    product_category: str | None
    embedding: Any
    brand_id: uuid.UUID | None


@dataclass
class NewItem:
    id: uuid.UUID
    fields: dict[str, Any]
    vector: list[float] | None
    notes: list[str] = field(default_factory=list)

    @property
    def photo(self) -> str:
        return str(self.fields["images"][0]["url"])


def convert(old: OldItem, sites: Mapping[str, str] | None = None) -> NewItem:
    """The product this item becomes. `sites` maps a store's name (lower case) to its address, for
    links that were saved without it. Raises LeftOut."""
    if old.brand_id is not None:
        raise LeftOut("a brand's own item: it moves with the brand")
    notes: list[str] = []
    title = _text(old.title)
    if not title:
        raise LeftOut("no title")
    if len(title) > 200:
        title = title[:200].rstrip()
        notes.append("the title was cut to 200 characters")
    paise = price_paise(old.price_value, old.price)
    if paise is None:
        raise LeftOut("no price")
    if price_paise(None, old.price) not in (None, paise):
        notes.append("the price as text and as a number differ")
    if price_paise(old.price_value, None) is None and len(_NUMBER.findall(old.price or "")) > 1:
        notes.append("the price was picked from a text with several numbers")
    gender = _GENDERS.get(_text(old.gender).lower())
    if gender is None:
        raise LeftOut("unknown gender")
    photos = _photos(old)
    if not photos:
        raise LeftOut("no photo")
    link = _address(old.product_link, (sites or {}).get(_text(old.store).casefold(), ""))
    if not link:
        notes.append("no link to the shop")
    try:
        vector: list[float] | None = vector_from({"embedding": _parsed(old.embedding)})
    except EmbeddingUnavailable as error:
        vector = None
        why = str(error).removeprefix("embedding service ").removeprefix("sent ")
        notes.append(f"embedding skipped: {why.replace('did not send', 'not')}")
    category = _text(old.product_category)[:120]
    return NewItem(
        id=old.item_id,
        fields={
            "source": CatalogItem.Source.SCRAPED,
            "brand_name": _text(old.store)[:120].rstrip(),
            "title": title,
            "category_slug": category_slug(category),
            "category_name": category[:1].upper() + category[1:] or "Other",
            "gender": gender,
            "min_price_paise": paise,
            "max_price_paise": paise,
            "images": [
                {"url": url, "position": position, "alt": ""}
                for position, url in enumerate(photos, start=1)
            ],
            # The old sizes are not used: a script made up S, M and L for every item.
            "variants": [
                {
                    "id": str(uuid.uuid5(old.item_id, "default")),
                    "size": "",
                    "color": "",
                    "price_paise": paise,
                    "mrp_paise": paise,
                }
            ],
            "external_url": link,
        },
        vector=vector,
        notes=notes,
    )


def price_paise(number: float | None, text: str | None) -> int | None:
    """The price in paise: the number, or else the price in the text. None if neither is one."""
    for amount in (str(number), _price_in(text or "")):
        try:
            paise = round(Decimal(amount) * 100)
        except (ArithmeticError, ValueError):  # not a number, NaN or infinity
            continue
        if 0 < paise <= INT4_MAX:
            return paise
    return None


def _price_in(text: str) -> str:
    """The first number after a currency sign, or else the first one. Never a percentage."""
    found = [number for number in _NUMBER.finditer(text) if not number["percent"]]
    found.sort(key=lambda number: not number["currency"])  # keeps the order otherwise
    return re.sub(r"[\s,]", "", found[0]["amount"]) if found else ""


def _text(value: object) -> str:
    """The text on one line, without what cannot be stored, or "" if there is none."""
    if not isinstance(value, str):
        return ""
    text = " ".join(value.replace("\x00", " ").split())
    return "" if text.lower() in _EMPTY else text


def json_or_none(text: str | bytes) -> Any:
    """None for what Python cannot read, a number of over 4,300 digits included."""
    try:
        return json.loads(text)
    except (ValueError, RecursionError):
        return None


def _parsed(value: object) -> object:
    """JSON that was saved as a string inside JSON."""
    return json_or_none(value) if isinstance(value, str) else value


def _photos(old: OldItem) -> list[str]:
    """The main photo, then the others, each once and in their order."""
    images = _parsed(old.images)
    others = images if isinstance(images, list) else []
    urls = [old.image_url, *(i.get("url") if isinstance(i, dict) else i for i in others)]
    return list(dict.fromkeys(url for url in map(_address, urls) if url))


def _address(value: object, site: str = "") -> str:
    """A whole https address, or "" if it cannot be made into one."""
    url = value.strip().replace(" ", "%20") if isinstance(value, str) else ""
    if url.startswith("//"):
        url = f"https:{url}"
    elif url.startswith("/") and site:
        url = site.rstrip("/") + url
    elif url.lower().startswith("http://"):
        url = "https" + url[4:]
    if len(url) > _MAX_URL:
        return ""
    try:
        return _url.validate_python(url)
    except ValidationError:
        return ""


def site_address(value: str) -> str:
    """A shop's own address for `sites`: https, and no path. Raises ValueError."""
    parts = urlsplit(_url.validate_python(value))
    if parts.path.strip("/") or parts.query or parts.fragment:
        raise ValueError("only the shop's address, without a path")
    return f"https://{parts.netloc}"
