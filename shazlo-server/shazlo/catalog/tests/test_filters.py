"""The feed's discount, colour and city filters, and the filter screen's options (B25)."""

import uuid
from typing import Any

import pytest

from shazlo.catalog.models import BrandProfile, CatalogItem
from shazlo.catalog.selectors import ProductFilters, filter_options, product_list
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory, variant

pytestmark = pytest.mark.django_db


def shown(**fields: Any) -> CatalogItem:
    """A vendor's product in the feed, every size in stock, and no brand profile (so no city)."""
    return VendorCatalogItemFactory.create(feed_eligible=True, in_stock=True, **fields)


def titles(**filters: Any) -> set[str]:
    return {item.title for item in product_list(ProductFilters(**filters))}


def store(city: str, *, published: bool = True, name: str = "Asha") -> uuid.UUID:
    vendor_id = uuid.uuid4()
    BrandProfile.objects.create(
        vendor_id=vendor_id, published=published, slug="s", brand_name=name, city=city, version=1
    )
    return vendor_id


# --- the derived columns -----------------------------------------------------------------------


def test_discount_and_colour_families_are_worked_out_from_the_variants_on_save() -> None:
    item = shown(
        variants=[variant(70000, mrp_paise=100000, color="Navy"), variant(90000, color="Olive")]
    )
    assert (item.max_discount_bps, item.color_families) == (3000, ["blue", "green"])


def test_they_follow_a_change_of_variants_even_when_only_variants_are_saved() -> None:
    item = shown(variants=[variant(70000, mrp_paise=100000, color="Navy")])
    item.variants = [variant(100000, mrp_paise=100000, color="Pink")]
    item.save(update_fields=["variants"])
    item.refresh_from_db()
    assert (item.max_discount_bps, item.color_families) == (0, ["pink"])


# --- the filters --------------------------------------------------------------------------------


def test_a_discount_filter_keeps_products_with_some_size_at_least_that_much_off() -> None:
    shown(title="30 off", variants=[variant(70000, mrp_paise=100000)])
    shown(title="20 off", variants=[variant(80000, mrp_paise=100000)])
    shown(title="full price", variants=[variant(100000, mrp_paise=100000)])
    assert titles(min_discount_bps=2500) == {"30 off"}
    assert titles(min_discount_bps=2000) == {"30 off", "20 off"}


def test_a_colour_filter_keeps_products_with_some_size_in_one_of_the_families() -> None:
    shown(title="navy", variants=[variant(color="Navy Blue")])
    shown(title="olive", variants=[variant(color="Olive")])
    shown(title="maroon", variants=[variant(color="Maroon")])
    assert titles(colors=["blue"]) == {"navy"}
    assert titles(colors=["blue", "green"]) == {"navy", "olive"}


def test_a_city_filter_keeps_products_of_stores_in_that_city_ignoring_case() -> None:
    ahmedabad, mumbai = store("Ahmedabad"), store("Mumbai")
    hidden_profile = store("Ahmedabad", published=False)
    for title, vendor_id in (("amd", ahmedabad), ("bom", mumbai), ("unpublished", hidden_profile)):
        VendorCatalogItemFactory.create(
            title=title, vendor_id=vendor_id, feed_eligible=True, in_stock=True
        )
    shown(title="no profile")  # no published store, so no city
    assert titles(cities=[" ahmedabad "]) == {"amd"}
    assert titles(cities=["Ahmedabad", "MUMBAI"]) == {"amd", "bom"}


# --- the filter screen's options -------------------------------------------------------------


def test_options_list_only_what_the_feed_holds_for_the_collection() -> None:
    shown(
        gender="women",
        category_slug="kurtas",
        category_name="Kurtas",
        fabric="Cotton",
        min_price_paise=50000,
        max_price_paise=90000,
        variants=[variant(color="Pink")],
    )
    shown(gender="unisex", category_slug="kurtas", category_name="Kurtas", fabric="cotton")
    shown(gender="women", category_slug="sarees", category_name="Sarees", fabric="Silk")
    shown(gender="men", category_slug="shirts", category_name="Shirts", fabric="Linen")
    CatalogItemFactory.create(gender="women", category_slug="hidden", feed_eligible=False)

    options = filter_options("women")
    assert [(c.slug, c.name, c.count) for c in options.categories] == [
        ("kurtas", "Kurtas", 2),  # unisex counts for both collections
        ("sarees", "Sarees", 1),
    ]
    assert {(m.name.lower(), m.count) for m in options.materials} == {("cotton", 2), ("silk", 1)}
    assert options.colors == ["pink"]
    assert options.min_price_paise == 50000


def test_stores_and_cities_come_from_published_profiles_with_something_in_the_feed() -> None:
    amd = store("Ahmedabad", name="Asha")
    bom = store("Mumbai", name="Bela")
    store("Delhi", name="Nothing in the feed")
    for vendor_id in (amd, bom):
        VendorCatalogItemFactory.create(vendor_id=vendor_id, feed_eligible=True, in_stock=True)
    options = filter_options(None)
    assert [(s.name, s.city) for s in options.stores] == [("Asha", "Ahmedabad"), ("Bela", "Mumbai")]
    assert options.cities == ["Ahmedabad", "Mumbai"]


def test_an_empty_feed_has_no_price_range_and_no_options() -> None:
    options = filter_options("men")
    assert (options.min_price_paise, options.max_price_paise) == (None, None)
    assert (options.categories, options.colors, options.stores, options.cities) == ([], [], [], [])
