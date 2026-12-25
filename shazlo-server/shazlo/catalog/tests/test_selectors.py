"""Which items a shopper can see, and how the filters narrow them."""

import uuid

import pytest

from shazlo.catalog.models import CatalogItem
from shazlo.catalog.selectors import ProductFilters, product_get, product_list
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory

pytestmark = pytest.mark.django_db


def eligible(**fields: object) -> CatalogItem:
    """A product in the feed: a vendor's, with a size in stock."""
    return VendorCatalogItemFactory.create(feed_eligible=True, in_stock=True, **fields)


def titles(filters: ProductFilters | None = None) -> set[str]:
    return {item.title for item in product_list(filters)}


# --- product_get ----------------------------------------------------------------------


def test_an_approved_item_is_found_even_before_it_has_an_embedding() -> None:
    item = CatalogItemFactory.create(feed_eligible=False)
    assert product_get(item.pk) == item


def test_a_hidden_item_looks_like_one_that_does_not_exist() -> None:
    item = CatalogItemFactory.create(status=CatalogItem.Status.HIDDEN)
    assert product_get(item.pk) is None


def test_an_unknown_id_is_none() -> None:
    assert product_get(uuid.uuid4()) is None


# --- product_list: who is in the feed -------------------------------------------------


def test_only_approved_items_with_an_embedding_are_listed() -> None:
    eligible(title="in the feed")
    CatalogItemFactory.create(title="no embedding yet", feed_eligible=False)
    CatalogItemFactory.create(title="hidden", status=CatalogItem.Status.HIDDEN)
    assert titles() == {"in the feed"}


def test_the_newest_item_comes_first() -> None:
    first = eligible(title="first")
    second = eligible(title="second")
    assert [item.pk for item in product_list()] == [second.pk, first.pk]


# --- filters --------------------------------------------------------------------------


def test_gender_includes_unisex_items() -> None:
    eligible(title="for women", gender=CatalogItem.Gender.WOMEN)
    eligible(title="for men", gender=CatalogItem.Gender.MEN)
    eligible(title="for anyone", gender=CatalogItem.Gender.UNISEX)
    assert titles(ProductFilters(gender="women")) == {"for women", "for anyone"}
    assert titles(ProductFilters(gender="men")) == {"for men", "for anyone"}


def test_price_matches_when_any_part_of_the_items_range_is_inside() -> None:
    eligible(title="cheap", min_price_paise=50000, max_price_paise=50000)
    eligible(title="straddles", min_price_paise=90000, max_price_paise=150000)
    eligible(title="dear", min_price_paise=300000, max_price_paise=300000)
    assert titles(ProductFilters(min_price_paise=100000, max_price_paise=200000)) == {"straddles"}
    assert titles(ProductFilters(max_price_paise=60000)) == {"cheap"}
    assert titles(ProductFilters(min_price_paise=200000)) == {"dear"}


def test_price_limits_are_inclusive() -> None:
    eligible(title="exactly 1000", min_price_paise=100000, max_price_paise=100000)
    both = ProductFilters(min_price_paise=100000, max_price_paise=100000)
    assert titles(both) == {"exactly 1000"}


def test_fabric_ignores_case_and_accepts_several() -> None:
    eligible(title="cotton", fabric="Cotton")
    eligible(title="silk", fabric="silk")
    eligible(title="linen", fabric="Linen")
    assert titles(ProductFilters(fabrics=["COTTON", " Silk "])) == {"cotton", "silk"}


def test_category_and_vendor_and_source_filters() -> None:
    vendor_item = VendorCatalogItemFactory.create(
        title="vendor kurta", feed_eligible=True, in_stock=True
    )
    eligible(title="other kurta")
    eligible(title="other saree", category_slug="sarees")
    assert vendor_item.vendor_id is not None
    assert titles(ProductFilters(categories=["sarees"])) == {"other saree"}
    assert titles(ProductFilters(vendor_ids=[vendor_item.vendor_id])) == {"vendor kurta"}
    assert titles(ProductFilters(source="vendor")) == {"vendor kurta", "other kurta", "other saree"}
    assert titles(ProductFilters(source="scraped")) == set()


def test_pieces_that_cannot_be_bought_here_stay_out_of_the_feed() -> None:
    """The app offers only Add to bag: a scraped piece, or a vendor's piece whose commission is
    not known yet, would be a card nobody can buy."""
    eligible(title="buyable")
    CatalogItemFactory.create(title="scraped", feed_eligible=True)
    eligible(title="no commission yet", commission_bps=None)
    assert titles() == {"buyable"}


def test_every_filter_must_match() -> None:
    eligible(title="match", gender="women", fabric="cotton", category_slug="kurtas")
    eligible(title="wrong fabric", gender="women", fabric="silk", category_slug="kurtas")
    eligible(title="wrong category", gender="women", fabric="cotton", category_slug="sarees")
    both = ProductFilters(gender="women", fabrics=["cotton"], categories=["kurtas"])
    assert titles(both) == {"match"}


def test_no_filters_means_everything_eligible() -> None:
    eligible(title="a")
    eligible(title="b")
    assert titles(ProductFilters()) == {"a", "b"}
