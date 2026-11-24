"""The Stores screen (stores) and the feed's Stores filter (vendorIds and brands), B11."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import BrandProfile, CatalogItem
from shazlo.catalog.selectors import ProductFilters, product_list, stores_list
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory

pytestmark = pytest.mark.django_db


def local_store(name: str, city: str = "Ahmedabad", *, published: bool = True) -> uuid.UUID:
    vendor_id = uuid.uuid4()
    BrandProfile.objects.create(
        vendor_id=vendor_id,
        published=published,
        slug=name.lower(),
        brand_name=name,
        city=city,
        logo_url=f"https://img.test/{name}.png",
        version=1,
    )
    return vendor_id


def vendor_product(vendor_id: uuid.UUID, gender: str = "women", photo: str = "a") -> CatalogItem:
    return VendorCatalogItemFactory.create(
        vendor_id=vendor_id,
        gender=gender,
        feed_eligible=True,
        in_stock=True,
        images=[{"url": f"https://img.test/{photo}.jpg", "position": 1}],
    )


def label_product(brand: str, gender: str = "women", **fields: Any) -> CatalogItem:
    return CatalogItemFactory.create(brand_name=brand, gender=gender, feed_eligible=True, **fields)


def test_local_stores_and_labels_are_listed_together_by_name() -> None:
    asha = local_store("Asha")
    vendor_product(asha)
    label_product("Zara")
    assert [(s.kind, s.name) for s in stores_list()] == [("local", "Asha"), ("label", "Zara")]


def test_a_store_card_shows_its_city_logo_collections_and_two_newest_photos() -> None:
    asha = local_store("Asha", city="Ahmedabad")
    made = [vendor_product(asha, photo=p) for p in ("old", "middle", "new")]
    made.append(vendor_product(asha, gender="unisex", photo="newest"))
    start = datetime(2026, 11, 1, tzinfo=UTC)
    for days, product in enumerate(made):  # created a day apart, oldest first
        CatalogItem.objects.filter(pk=product.pk).update(created_at=start + timedelta(days=days))
    (card,) = stores_list()
    assert (card.vendor_id, card.city, card.logo_url) == (
        asha,
        "Ahmedabad",
        "https://img.test/Asha.png",
    )
    assert card.genders == ["women", "men"]  # a unisex product counts for both
    assert card.preview_images == ["https://img.test/newest.jpg", "https://img.test/new.jpg"]


def test_a_store_with_nothing_in_the_feed_or_an_unpublished_profile_is_not_listed() -> None:
    local_store("Empty")
    hidden = local_store("Hidden", published=False)
    vendor_product(hidden)
    CatalogItemFactory.create(brand_name="Not in feed", feed_eligible=False)
    assert stores_list() == []


def test_the_collection_and_the_search_narrow_the_list() -> None:
    vendor_product(local_store("Asha"), gender="women")
    vendor_product(local_store("Bela"), gender="men")
    label_product("Zara", gender="unisex")
    assert [s.name for s in stores_list("men")] == ["Bela", "Zara"]
    assert [s.name for s in stores_list(search="ZA")] == ["Zara"]


def test_labels_differing_only_in_letter_case_are_one_store() -> None:
    label_product("Zara")
    label_product("ZARA")
    assert len(stores_list()) == 1


def test_the_feed_can_be_narrowed_to_local_stores_and_labels_together() -> None:
    asha, bela = local_store("Asha"), local_store("Bela")
    mine = vendor_product(asha)
    vendor_product(bela)
    zara = label_product("Zara")
    label_product("Mango")
    chosen = product_list(ProductFilters(vendor_ids=[asha], brands=["zara"]))
    assert {item.pk for item in chosen} == {mine.pk, zara.pk}
    only_labels = product_list(ProductFilters(brands=[" ZARA "]))
    assert {item.pk for item in only_labels} == {zara.pk}


@pytest.mark.usefixtures("firebase")
def test_a_guest_sees_the_stores_screen(graphql: GraphQL, firebase: FirebaseKit) -> None:
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    vendor_product(local_store("Asha"))
    query = "{ stores(gender: WOMEN) { kind name city genders previewImages vendorId brand } }"
    (card,) = graphql(query, token=token)["data"]["stores"]
    assert (card["kind"], card["name"], card["genders"], card["brand"]) == (
        "LOCAL",
        "Asha",
        ["WOMEN"],
        None,
    )


@pytest.mark.usefixtures("firebase")
@pytest.mark.parametrize(
    ("query", "variables"),
    [
        ('{ stores(search: "%s") { name } }' % ("x" * 81), {}),
        (
            "query ($i: FeedInput!) { feed(input: $i) { slateId } }",
            {"i": {"brands": ["x"] * 21}},
        ),
    ],
)
def test_a_search_or_a_brand_list_out_of_range_is_refused(
    graphql: GraphQL, firebase: FirebaseKit, query: str, variables: dict[str, Any]
) -> None:
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    body = graphql(query, variables, token=token)
    assert body["errors"][0]["extensions"]["code"] == "validation_error"
