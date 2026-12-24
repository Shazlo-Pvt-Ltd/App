"""Other shops' (scraped) products do not reach the app unless SHOW_SCRAPED_PRODUCTS is on (#159).

The rest of the tests run with it on. Here each way a customer can see a product is asked for
over HTTP with it off, as in production."""

import json
import uuid
from typing import Any

import pytest
from django.test import Client
from graphql import GraphQLObjectType, get_named_type

from conftest import GraphQL
from shazlo.api.schema import schema
from shazlo.auth.tests.customers import code_of, make_customer
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import BrandProfile, CatalogItem
from shazlo.catalog.tests.factories import (
    CatalogItemFactory,
    ProductEmbeddingFactory,
    VendorCatalogItemFactory,
    unit_vector,
)
from shazlo.closets.services import closet_add_item, closet_create, closet_invite
from shazlo.feed.models import SwipeEvent
from shazlo.feed.services import SwipeData, swipe_record
from shazlo.users.models import User, UserProfile

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("firebase")]

PRODUCT = "id title brandName images { url }"
READS = {
    "product": f"query ($id: UUID!) {{ product(id: $id) {{ {PRODUCT} }} }}",
    "feed": f"query ($by: FeedInput!) {{ feed(input: $by) {{ products {{ {PRODUCT} }} }} }}",
    "feedFilterOptions": """{ feedFilterOptions { categories { slug count } materials { name }
        colors stores { name } priceRange { minPaise maxPaise } } }""",
    "stores": "{ stores { kind name previewImages } }",
    "likedProducts": f"{{ likedProducts {{ product {{ {PRODUCT} }} }} }}",
    "closets": f"{{ closets {{ itemCount items {{ {PRODUCT} }} }} }}",
    "closet": f"""query ($id: UUID!) {{ closet(id: $id) {{ itemCount items {{ {PRODUCT} }}
        entries {{ product {{ {PRODUCT} }} }} }} }}""",
    "closetInvitePreview": """query ($token: String!) {
        closetInvitePreview(token: $token) { itemCount previews } }""",
}
SWIPES = """mutation ($inputs: [SwipeInput!]!) {
    swipeEventsRecord(inputs: $inputs) { results { status code } } }"""
SAVE = """mutation ($closets: [UUID!]!, $id: UUID!) {
    closetAddItem(closetIds: $closets, productId: $id) { itemCount } }"""


def on_sale(factory: Any, name: str, **fields: Any) -> CatalogItem:
    """In the feed, with everything about it named after `name`."""
    item: CatalogItem = factory.create(
        title=f"{name} kurta",
        brand_name=name,
        category_slug=name,
        category_name=name,
        fabric=name,
        images=[{"url": f"https://img.example.test/{name}.jpg", "position": 1}],
        feed_eligible=True,
        **fields,
    )
    ProductEmbeddingFactory.create(product=item, embedding=unit_vector(1))
    return item


@pytest.fixture
def scraped() -> CatalogItem:
    return on_sale(CatalogItemFactory, "zara")


@pytest.fixture
def ours() -> CatalogItem:
    item = on_sale(VendorCatalogItemFactory, "asha", in_stock=True)
    assert item.vendor_id is not None
    BrandProfile.objects.create(
        vendor_id=item.vendor_id, published=True, slug="asha", brand_name="asha", version=1
    )
    return item


@pytest.fixture
def riya(firebase: FirebaseKit) -> tuple[User, str]:
    user, token = make_customer(firebase, "Riya")
    UserProfile.objects.create(user=user)
    return user, token


@pytest.fixture
def seen_before(
    riya: tuple[User, str], scraped: CatalogItem, ours: CatalogItem, settings: Any
) -> dict[str, Any]:
    """Both products are in the person's Liked list and closet, from when scraped ones were
    shown; then the switch goes off. Returns what the reads take."""
    user, _ = riya
    closet = closet_create(user, "Wedding")
    for item in (ours, scraped):
        like = SwipeData(
            product_id=item.pk, action=SwipeEvent.Action.LIKE, client_event_id=uuid.uuid4()
        )
        swipe_record(user, like)
        closet_add_item(user, [closet.pk], item.pk)
    settings.SHOW_SCRAPED_PRODUCTS = False
    return {"id": str(closet.pk), "token": closet_invite(user, closet.pk), "by": {}}


def test_every_read_that_can_hold_a_product_is_tested_here() -> None:
    """A new screen has to be added to READS. A cart and orders hold only bought products, which
    a scraped one cannot be."""
    found = set()
    for name, field in schema._schema.query_type.fields.items():  # type: ignore[union-attr]
        seen, waiting = set(), [get_named_type(field.type)]
        while waiting:
            kind = waiting.pop()
            if kind.name not in seen and isinstance(kind, GraphQLObjectType):
                seen.add(kind.name)
                waiting += [get_named_type(inner.type) for inner in kind.fields.values()]
        if "Product" in seen:
            found.add(name)
    assert found and found - {"cart", "order", "orders", "checkoutAttempt"} <= set(READS)


@pytest.mark.parametrize("read", sorted(set(READS) - {"product", "feed"}))
def test_a_list_shows_ours_and_never_the_scraped_one(
    graphql: GraphQL, riya: tuple[User, str], seen_before: dict[str, Any], read: str
) -> None:
    body = json.dumps(graphql(READS[read], seen_before, token=riya[1]))
    assert '"errors"' not in body and "zara" not in body
    assert "asha" in body
    assert '"itemCount": 2' not in body


@pytest.mark.parametrize(
    ("by", "offered"),
    [
        ({}, ["asha kurta"]),
        ({"source": "scraped"}, []),
        ({"brands": ["Zara"]}, []),
        ({"categories": ["zara"]}, []),
    ],
)
def test_the_feed_never_offers_a_scraped_product(
    graphql: GraphQL,
    riya: tuple[User, str],
    scraped: CatalogItem,
    ours: CatalogItem,
    settings: Any,
    by: dict[str, Any],
    offered: list[str],
) -> None:
    settings.SHOW_SCRAPED_PRODUCTS = False
    feed = graphql(READS["feed"], {"by": by}, token=riya[1])["data"]["feed"]
    assert [product["title"] for product in feed["products"]] == offered


def test_a_link_to_a_scraped_product_opens_nothing(
    graphql: GraphQL,
    client: Client,
    riya: tuple[User, str],
    scraped: CatalogItem,
    ours: CatalogItem,
    settings: Any,
) -> None:
    settings.SHOW_SCRAPED_PRODUCTS = False
    opened = {
        item.brand_name: graphql(READS["product"], {"id": str(item.pk)}, token=riya[1])
        for item in (scraped, ours)
    }
    assert opened["zara"] == {"data": {"product": None}}
    assert opened["asha"]["data"]["product"]["title"] == "asha kurta"
    page = "/api/v1/public/products/{}"
    assert client.get(page.format(scraped.pk)).status_code == 404
    assert client.get(page.format(ours.pk)).status_code == 200


def test_an_invite_page_leaves_the_scraped_photo_out(
    client: Client, seen_before: dict[str, Any]
) -> None:
    page = client.get(f"/api/v1/public/closet-invites/{seen_before['token']}").json()
    assert (page["item_count"], page["previews"]) == (1, ["https://img.example.test/asha.jpg"])


def test_a_scraped_product_can_no_longer_be_swiped_or_saved(
    graphql: GraphQL, riya: tuple[User, str], seen_before: dict[str, Any], scraped: CatalogItem
) -> None:
    """An app that still has the card from before gets the answer of a product that is gone."""
    swipe = {"productId": str(scraped.pk), "action": "LIKE", "clientEventId": str(uuid.uuid4())}
    body = graphql(SWIPES, {"inputs": [swipe]}, token=riya[1])
    gone = graphql(
        SWIPES,
        {"inputs": [swipe | {"productId": str(uuid.uuid4()), "clientEventId": str(uuid.uuid4())}]},
        token=riya[1],
    )
    assert body == gone
    saved = graphql(SAVE, {"closets": [seen_before["id"]], "id": str(scraped.pk)}, token=riya[1])
    assert code_of(saved) == "not_found"


def test_switched_on_again_everything_is_back(
    graphql: GraphQL, riya: tuple[User, str], seen_before: dict[str, Any], settings: Any
) -> None:
    """They are hidden, not removed: staging can switch them on for testing."""
    settings.SHOW_SCRAPED_PRODUCTS = True
    for read in set(READS) - {"product", "feed"}:
        assert "zara" in json.dumps(graphql(READS[read], seen_before, token=riya[1])), read
