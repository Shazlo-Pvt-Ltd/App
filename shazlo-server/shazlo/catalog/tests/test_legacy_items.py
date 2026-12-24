"""One row of the old backend's api_item to one product. The rows here are the shapes its import
code could write (backend/backend/api/views/item_views.py), and some it could not."""

import uuid
from typing import Any

import pytest

from shazlo.catalog.legacy_items import LeftOut, OldItem, convert, price_paise
from shazlo.catalog.tests.factories import unit_vector

PHOTO = "https://res.cloudinary.com/shazlo/image/upload/v1/a.jpg"


def old(**changes: Any) -> OldItem:
    values: dict[str, Any] = {
        "item_id": uuid.uuid4(),
        "title": "Crew Neck Cardigan",
        "store": "MnS",
        "price": "₹2,999.00",
        "price_value": 2999.0,
        "gender": "women",
        "image_url": PHOTO,
        "images": [PHOTO],
        "product_link": "https://www.example.com/cardigan",
        "product_category": "tops",
        "embedding": unit_vector(3),
        "brand_id": None,
    }
    return OldItem(**{**values, **changes})


def reason(**changes: Any) -> str:
    with pytest.raises(LeftOut) as left_out:
        convert(old(**changes))
    return str(left_out.value)


def test_a_complete_item() -> None:
    row = old()
    new = convert(row)
    assert new.id == row.item_id
    assert new.fields["source"] == "scraped"
    assert (new.fields["title"], new.fields["brand_name"]) == ("Crew Neck Cardigan", "MnS")
    assert (new.fields["category_slug"], new.fields["category_name"]) == ("tops", "Tops")
    assert new.fields["gender"] == "women"
    assert new.fields["min_price_paise"] == new.fields["max_price_paise"] == 299900
    assert new.fields["images"] == [{"url": PHOTO, "position": 1, "alt": ""}]
    assert new.fields["external_url"] == "https://www.example.com/cardigan"
    [variant] = new.fields["variants"]
    assert (variant["price_paise"], variant["mrp_paise"]) == (299900, 299900)
    assert (variant["size"], variant["color"]) == ("", "")
    assert new.vector == unit_vector(3)
    assert new.notes == []


def test_the_same_item_gives_the_same_variant_id_every_time() -> None:
    row = old()
    first, second = convert(row), convert(row)
    assert first.fields == second.fields
    assert first.fields["variants"][0]["id"] != convert(old()).fields["variants"][0]["id"]


@pytest.mark.parametrize(
    ("text", "paise"),
    [
        ("₹ 5,950.00", 595000),
        ("₹2399", 239900),
        ("₹1,405.31", 140531),
        ("RS. 5,900.00", 590000),
        ("Rs.999", 99900),
        ("₹1,999INR", 199900),
        ("₹1,23,456.50", 12345650),
        ("1299.5", 129950),
        ("₹0.29", 29),  # 0.29 * 100 is 28.999999999999996 in floats
        ("₹2 999", 299900),
        ("₹2\u00a0999.50", 299950),  # a space that does not break, as shops write it
        ("₹1 23 456", 12345600),
        ("999 INR", 99900),
    ],
)
def test_text_prices(text: str, paise: int) -> None:
    assert price_paise(None, text) == paise
    assert convert(old(price=text, price_value=None)).fields["min_price_paise"] == paise


@pytest.mark.parametrize(
    ("text", "paise"),
    [
        ("20% off ₹999", 99900),
        ("Flat 20 % off: Rs. 1,299", 129900),
        ("₹999 ₹1,999", 99900),  # what it costs now, then what it cost before
        ("₹999 (50% off)", 99900),
        ("₹999 100% cotton", 99900),
        ("Pack of 2 ₹1,499", 149900),
        ("Rs 999 MRP Rs 1999", 99900),
    ],
)
def test_a_price_among_other_numbers_is_found_and_noted(text: str, paise: int) -> None:
    new = convert(old(price=text, price_value=None))
    assert new.fields["min_price_paise"] == paise
    assert new.notes == ["the price was picked from a text with several numbers"]
    assert convert(old(price=text, price_value=paise / 100)).notes == []  # nothing was picked


def test_a_percentage_alone_is_not_a_price() -> None:
    assert reason(price="20% off", price_value=None) == "no price"


@pytest.mark.parametrize("text", ["", "nan", "Sold out", "₹0", "₹0.00", None, "-", "9" * 40])
def test_an_item_without_a_usable_price_is_left_out(text: str | None) -> None:
    assert reason(price=text, price_value=None) == "no price"


@pytest.mark.parametrize("number", [float("nan"), float("inf"), 0.0, -5.0, 1e30])
def test_a_useless_number_falls_back_to_the_text(number: float) -> None:
    assert convert(old(price="₹1,299", price_value=number)).fields["min_price_paise"] == 129900


def test_the_number_wins_over_the_text_and_says_so() -> None:
    new = convert(old(price="₹2,999.00", price_value=1405.31))
    assert new.fields["min_price_paise"] == 140531
    assert new.notes == ["the price as text and as a number differ"]


@pytest.mark.parametrize(
    ("before", "after"),
    [("", "women"), (None, "women"), ("nan", "women"), ("  ", "women"), ("Men", "men")]
    + [("WOMEN", "women"), ("unisex", "unisex")],
)
def test_gender(before: str | None, after: str) -> None:
    assert convert(old(gender=before)).fields["gender"] == after


def test_a_gender_nobody_wrote_a_rule_for_is_not_guessed() -> None:
    assert reason(gender="kids") == "unknown gender"


@pytest.mark.parametrize("category", [None, "", "nan"])
def test_no_category(category: str | None) -> None:
    new = convert(old(product_category=category))
    assert (new.fields["category_slug"], new.fields["category_name"]) == ("other", "Other")


@pytest.mark.parametrize(
    "images",
    [
        None,
        [],
        "",
        {},
        [None, 5, "", "nan", {"a": 1}],
        "not json",
        7,
    ],
)
def test_images_that_are_not_a_list_of_urls_leave_the_main_photo(images: Any) -> None:
    assert [i["url"] for i in convert(old(images=images)).fields["images"]] == [PHOTO]


def test_images_are_put_in_order_once_each() -> None:
    second = "https://cdn.example.com/b.jpg?v=1&width=533"
    new = convert(old(images=[second, PHOTO, second]))
    assert [(i["url"], i["position"]) for i in new.fields["images"]] == [(PHOTO, 1), (second, 2)]


def test_images_as_json_in_a_string_and_as_objects() -> None:
    second = "https://cdn.example.com/b.jpg"
    for images in (f'["{PHOTO}", "{second}"]', [{"url": second}]):
        urls = [i["url"] for i in convert(old(images=images)).fields["images"]]
        assert urls == [PHOTO, second]


def test_addresses_are_made_whole() -> None:
    new = convert(
        old(
            image_url="//bijoi.in/cdn/a b.jpg?v=1",
            images=["http://cdn.example.com/b.jpg"],
            product_link="http://bijoi.in/products/saree",
        )
    )
    urls = [i["url"] for i in new.fields["images"]]
    assert urls == ["https://bijoi.in/cdn/a%20b.jpg?v=1", "https://cdn.example.com/b.jpg"]
    assert new.fields["external_url"] == "https://bijoi.in/products/saree"


@pytest.mark.parametrize(
    "url",
    ["", "nan", "/a.jpg", "ftp://x/a.jpg", "javascript:alert(1)", "https://", "https://u:p@x/a"]
    + ["https://x/" + "a" * 500, "https://x/a\x00.jpg"],
)
def test_no_usable_photo(url: str) -> None:
    assert reason(image_url=url, images=None) == "no photo"


def test_a_link_without_its_shop_needs_to_be_told_which() -> None:
    path = "/crew-neck-cardigan/p/P60707600.html"
    without = convert(old(product_link=path))
    assert without.fields["external_url"] == ""
    assert without.notes == ["no link to the shop"]
    with_site = convert(old(product_link=path), {"mns": "https://shop.example"})
    assert with_site.fields["external_url"] == "https://shop.example" + path
    assert with_site.notes == []


@pytest.mark.parametrize("link", [None, "", "nan", "javascript:alert(1)", "//", "https://x/\x00"])
def test_no_usable_link(link: str | None) -> None:
    new = convert(old(product_link=link), {"mns": "https://shop.example"})
    assert new.fields["external_url"] == ""


@pytest.mark.parametrize(
    "embedding",
    [
        None,
        [],
        unit_vector(3)[:-1],
        [*unit_vector(3), 0.0],
        [0.0] * 512,
        ["0.1"] * 512,
        [None] * 512,
        {"a": 1},
        "x",
        unit_vector(3)[:-1] + [float("nan")],
    ],
)
def test_a_vector_that_cannot_be_used_is_skipped_and_the_item_kept(embedding: Any) -> None:
    new = convert(old(embedding=embedding))
    assert new.vector is None
    assert len(new.notes) == 1 and new.notes[0].startswith("embedding skipped")


def test_a_vector_as_json_in_a_string() -> None:
    assert convert(old(embedding=str(unit_vector(3)))).vector == unit_vector(3)


def test_other_reasons_to_leave_an_item_out() -> None:
    assert reason(brand_id=uuid.uuid4()) == "a brand's own item: it moves with the brand"
    assert reason(title="  ") == "no title"
    assert reason(title="nan") == "no title"
    assert reason(title="\x00") == "no title"


def test_text_that_is_too_long_or_untidy() -> None:
    new = convert(old(title=" Linen \n  shirt " + "x" * 250, store=" Zara\t" + "y" * 200))
    assert new.fields["title"].startswith("Linen shirt x")
    assert len(new.fields["title"]) == 200
    assert len(new.fields["brand_name"]) == 120
    assert new.notes == ["the title was cut to 200 characters"]
    assert len(convert(old(product_category="z" * 200)).fields["category_slug"]) <= 80
