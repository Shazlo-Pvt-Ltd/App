"""Size guides (B24): a brand's size charts, from its brand profile, and Product.sizeChart."""

import uuid
from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from conftest import GraphQL
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.events import event_receive
from shazlo.catalog.models import BrandProfile
from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.catalog.tests.test_events import (
    PRODUCT_ID,
    VENDOR_ID,
    brand_published,
    envelope,
    known_vendor,  # noqa: F401
    published,
)
from shazlo.core.exceptions import ApplicationError

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("known_vendor")]

BOTTOMS = {
    "size_group": "bottoms",
    "measurements": {
        "M": {"waist": 72, "hip": 96, "inseam": 78, "length": 102},
        "XS": {"waist": 64, "hip": 88, "inseam": 76, "length": None},
        "28": {"waist": 71.5, "hip": 95, "inseam": 77, "length": 101},
    },
    "photo_url": "https://img.test/chart.jpg",
}
CHART = """query ($id: UUID!) { product(id: $id) { sizeChart {
  sizeGroup unit columns rows { size values } photoUrl
} } }"""


def with_charts(*charts: dict[str, Any], version: int = 2) -> None:
    assert event_receive(brand_published(version=version, size_charts=list(charts))) == "accepted"


def chart_of(graphql: GraphQL, firebase: FirebaseKit, product_id: uuid.UUID) -> Any:
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    body = graphql(CHART, {"id": str(product_id)}, token=token)
    assert "errors" not in body, body
    return body["data"]["product"]["sizeChart"]


def test_a_brand_profile_keeps_its_size_charts_by_group() -> None:
    with_charts(BOTTOMS)
    stored = BrandProfile.objects.get(pk=VENDOR_ID).size_charts
    assert set(stored) == {"bottoms"}
    assert stored["bottoms"]["photo_url"] == "https://img.test/chart.jpg"


def test_a_republished_profile_without_charts_has_none() -> None:
    with_charts(BOTTOMS)
    with_charts(version=3)
    assert BrandProfile.objects.get(pk=VENDOR_ID).size_charts == {}


@pytest.mark.usefixtures("firebase")
def test_a_product_shows_its_brands_chart_for_its_size_group_in_size_order(
    graphql: GraphQL, firebase: FirebaseKit
) -> None:
    with_charts(BOTTOMS)
    event_receive(envelope(published(size_group="bottoms")))
    assert chart_of(graphql, firebase, PRODUCT_ID) == {
        "sizeGroup": "bottoms",
        "unit": "cm",
        "columns": ["waist", "hip", "inseam", "length"],
        "rows": [
            {"size": "XS", "values": [64.0, 88.0, 76.0, None]},
            {"size": "M", "values": [72.0, 96.0, 78.0, 102.0]},
            {"size": "28", "values": [71.5, 95.0, 77.0, 101.0]},
        ],
        "photoUrl": "https://img.test/chart.jpg",
    }


@pytest.mark.usefixtures("firebase")
@pytest.mark.parametrize("size_group", [None, "tops"])  # no group, or a group without a chart
def test_without_a_matching_chart_there_is_no_size_guide(
    graphql: GraphQL, firebase: FirebaseKit, size_group: str | None
) -> None:
    with_charts(BOTTOMS)
    event_receive(envelope(published(size_group=size_group)))
    assert chart_of(graphql, firebase, PRODUCT_ID) is None


@pytest.mark.usefixtures("firebase")
def test_a_scraped_item_has_no_size_guide(graphql: GraphQL, firebase: FirebaseKit) -> None:
    scraped = CatalogItemFactory.create(attributes={"size_group": "bottoms"})
    assert chart_of(graphql, firebase, scraped.pk) is None


@pytest.mark.parametrize(
    "chart",
    [
        {**BOTTOMS, "size_group": "hats"},
        {**BOTTOMS, "measurements": {"28": {"chest": 90}}, "size_group": "tops"},  # waist size
        {**BOTTOMS, "measurements": {"M": {"chest": 90}}},  # not measured for bottoms
        {**BOTTOMS, "measurements": {"M": {"waist": 0}}},
        {**BOTTOMS, "measurements": {"M": {"waist": 300.5}}},
        {**BOTTOMS, "measurements": {"M": {"waist": 72.25}}},  # two decimals
        {**BOTTOMS, "photo_url": "http://img.test/chart.jpg"},
    ],
)
def test_a_chart_the_portal_would_not_accept_is_refused_whole(chart: dict[str, Any]) -> None:
    with pytest.raises(ApplicationError) as error:
        with_charts(chart)
    assert error.value.extra["code"] == "invalid_event"
    assert BrandProfile.objects.get(pk=VENDOR_ID).size_charts == {}


def test_two_charts_for_one_group_are_refused() -> None:
    with pytest.raises(ApplicationError):
        with_charts(BOTTOMS, BOTTOMS)


@pytest.mark.usefixtures("firebase")
def test_every_products_chart_in_one_response_is_one_query(
    graphql: GraphQL, firebase: FirebaseKit
) -> None:
    with_charts(BOTTOMS)
    ids = [uuid.uuid4() for _ in range(3)]
    for number, product_id in enumerate(ids, start=10):
        variant = {
            "variant_id": str(uuid.UUID(int=number)),
            "sku": f"S-{number}",
            "price_paise": 100,
            "mrp_paise": 100,
        }
        event_receive(
            envelope(
                published(product_id=str(product_id), size_group="bottoms", variants=[variant])
            )
        )
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    query = (
        "query {"
        + " ".join(
            f'p{n}: product(id: "{pid}") {{ sizeChart {{ unit }} }}' for n, pid in enumerate(ids)
        )
        + "}"
    )
    graphql(query, token=token)  # warm the sign-in cache
    with CaptureQueriesContext(connection) as queries:
        body = graphql(query, token=token)
    assert all(body["data"][f"p{n}"]["sizeChart"] for n in range(3))
    assert len([q for q in queries if "catalog_brandprofile" in q["sql"]]) == 1
