"""The feed's new filters and feedFilterOptions through the real endpoint (B25)."""

import uuid
from typing import Any

import pytest

from conftest import GraphQL
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.derive import COLOR_FAMILIES
from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.feed.graphql import ColorFamily

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

FEED = "query ($input: FeedInput!) { feed(input: $input) { products { title } } }"
OPTIONS = """query ($gender: ProductGender) { feedFilterOptions(gender: $gender) {
  priceRange { minPaise maxPaise } categories { slug name count } colors
  materials { name count } stores { vendorId name city } cities
} }"""


@pytest.fixture
def token(graphql: GraphQL, firebase: FirebaseKit) -> str:
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    return token


def feed_titles(graphql: GraphQL, token: str, **filters: Any) -> set[str]:
    body = graphql(FEED, {"input": filters}, token=token)
    assert "errors" not in body, body
    return {product["title"] for product in body["data"]["feed"]["products"]}


def test_the_app_can_ask_for_a_discount_and_a_colour(graphql: GraphQL, token: str) -> None:
    VendorCatalogItemFactory.create(
        title="navy sale",
        feed_eligible=True,
        in_stock=True,
        variants=[variant(70000, mrp_paise=100000, color="Navy")],
    )
    VendorCatalogItemFactory.create(
        title="pink", feed_eligible=True, in_stock=True, variants=[variant(color="Pink")]
    )
    assert feed_titles(graphql, token, minDiscountPercent=30) == {"navy sale"}
    assert feed_titles(graphql, token, colors=["PINK"]) == {"pink"}


@pytest.mark.parametrize(
    ("filters", "field"),
    [
        ({"minDiscountPercent": 0}, "minDiscountPercent"),
        ({"minDiscountPercent": 100}, "minDiscountPercent"),
        ({"cities": [" "]}, "cities"),
        ({"cities": ["x"] * 21}, "cities"),
        ({"cities": ["x" * 81]}, "cities"),
        ({"fabric": ["x"] * 21}, "fabric"),
        ({"fabric": ["x" * 81]}, "fabric"),
        ({"categories": ["x"] * 21}, "categories"),
        ({"categories": ["x" * 81]}, "categories"),
        ({"vendorIds": [str(uuid.uuid4()) for _ in range(21)]}, "vendorIds"),
        ({"colors": ["PINK"] * 9}, "colors"),
    ],
)
def test_a_filter_out_of_range_is_refused_naming_it(
    graphql: GraphQL, token: str, filters: dict[str, Any], field: str
) -> None:
    body = graphql(FEED, {"input": filters}, token=token)
    assert body["errors"][0]["extensions"]["extra"] == {"code": "validation_error", "field": field}


def test_every_list_filter_full_to_its_cap_is_accepted(graphql: GraphQL, token: str) -> None:
    filters = {
        "fabric": ["x" * 80] * 20,
        "categories": ["x" * 80] * 20,
        "vendorIds": [str(uuid.uuid4()) for _ in range(20)],
        "colors": [color.name for color in ColorFamily],
        "cities": ["x" * 80] * 20,
        "brands": ["x" * 120] * 20,
    }
    assert feed_titles(graphql, token, **filters) == set()


def test_an_unknown_colour_is_refused_by_the_schema(graphql: GraphQL, token: str) -> None:
    assert "errors" in graphql(FEED, {"input": {"colors": ["MAROON"]}}, token=token)


def test_a_guest_gets_the_filter_screens_options(graphql: GraphQL, token: str) -> None:
    VendorCatalogItemFactory.create(
        feed_eligible=True,
        in_stock=True,
        gender="women",
        category_slug="kurtas",
        category_name="Kurtas",
        fabric="Cotton",
        min_price_paise=50000,
        max_price_paise=90000,
        variants=[variant(color="Pink")],
    )
    options = graphql(OPTIONS, {"gender": "WOMEN"}, token=token)["data"]["feedFilterOptions"]
    assert options == {
        "priceRange": {"minPaise": 50000, "maxPaise": 90000},
        "categories": [{"slug": "kurtas", "name": "Kurtas", "count": 1}],
        "colors": ["PINK"],
        "materials": [{"name": "Cotton", "count": 1}],
        "stores": [],
        "cities": [],
    }


def test_an_empty_collection_has_no_price_range(graphql: GraphQL, token: str) -> None:
    options = graphql(OPTIONS, {"gender": "MEN"}, token=token)["data"]["feedFilterOptions"]
    assert options["priceRange"] is None


def test_the_apps_colour_list_is_the_catalogs() -> None:
    assert [color.value for color in ColorFamily] == list(COLOR_FAMILIES)
