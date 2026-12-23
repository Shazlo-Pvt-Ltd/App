"""The `product` GraphQL query and the public preview, through the real endpoints."""

import io
import json
import uuid
from typing import Any

import pytest
from django.test import Client

from conftest import GraphQL
from shazlo.auth.tests.firebase_support import FirebaseKit
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory

pytestmark = pytest.mark.django_db

PRODUCT = """
query ($id: UUID!) { product(id: $id) {
  id title description brandName fabric gender minPricePaise returnable returnWindowDays
  buyable externalUrl vendor { id name }
  images { url angle position } variants { id size color pricePaise mrpPaise }
} }
"""


def look_at(graphql: GraphQL, firebase: FirebaseKit, product_id: object) -> dict[str, Any]:
    """Start a session as a new guest, then ask for the product. Returns the whole body."""
    token = firebase.token()
    graphql("mutation { startSession { id } }", token=token)
    return graphql(PRODUCT, {"id": str(product_id)}, token=token)


@pytest.mark.usefixtures("firebase")
class TestProductQuery:
    def test_a_guest_can_look_at_a_product(self, graphql: GraphQL, firebase: FirebaseKit) -> None:
        item = VendorCatalogItemFactory.create(
            title="Block-print kurta",
            description="Hand block printed.",
            fabric="Cotton",
            min_price_paise=129900,
            max_price_paise=149900,
            returnable=True,
            return_window_days=7,
            images=[
                {"url": "https://img.test/b.jpg", "position": 1, "angle": "back"},
                {"url": "https://img.test/a.jpg", "position": 0, "angle": "front"},
            ],
            variants=[
                {
                    "id": str(uuid.uuid4()),
                    "size": "M",
                    "color": "Indigo",
                    "price_paise": 129900,
                    "mrp_paise": 159900,
                },
            ],
        )
        product = look_at(graphql, firebase, item.pk)["data"]["product"]
        assert (product["title"], product["fabric"], product["gender"]) == (
            "Block-print kurta",
            "Cotton",
            "women",
        )
        assert product["minPricePaise"] == 129900
        assert (product["returnable"], product["returnWindowDays"]) == (True, 7)
        assert product["buyable"] is True
        assert product["vendor"] == {"id": str(item.vendor_id), "name": "Asha Textiles"}
        # images come back in position order, whatever order they were stored in
        assert [image["angle"] for image in product["images"]] == ["front", "back"]
        assert product["variants"][0]["mrpPaise"] == 159900

    def test_a_scraped_item_is_not_buyable_and_links_out(
        self, graphql: GraphQL, firebase: FirebaseKit
    ) -> None:
        item = CatalogItemFactory.create(
            brand_name="Fabindia", external_url="https://shop.test/p/1"
        )
        product = look_at(graphql, firebase, item.pk)["data"]["product"]
        assert product["buyable"] is False
        assert product["vendor"] is None
        assert (product["brandName"], product["externalUrl"]) == (
            "Fabindia",
            "https://shop.test/p/1",
        )

    def test_a_hidden_or_unknown_product_is_null_not_an_error(
        self, graphql: GraphQL, firebase: FirebaseKit
    ) -> None:
        hidden = CatalogItemFactory.create(status=CatalogItem.Status.HIDDEN)
        for wanted in (hidden.pk, uuid.uuid4()):
            assert look_at(graphql, firebase, wanted) == {"data": {"product": None}}

    def test_you_must_be_signed_in(self, graphql: GraphQL) -> None:
        item = CatalogItemFactory.create()
        body = graphql(PRODUCT, {"id": str(item.pk)})
        assert body["errors"][0]["extensions"]["code"] == "unauthenticated"

    def test_one_malformed_image_or_variant_does_not_break_the_product(
        self, graphql: GraphQL, firebase: FirebaseKit
    ) -> None:
        good_variant = {"id": str(uuid.uuid4()), "price_paise": 50000}
        item = CatalogItemFactory.create(
            images=["not an image", {"url": ""}, {"url": "https://img.test/ok.jpg"}],
            variants=[
                "nope",
                {"id": "not-a-uuid", "price_paise": 1},
                {"id": str(uuid.uuid4())},
                good_variant,
            ],
        )
        product = look_at(graphql, firebase, item.pk)["data"]["product"]
        assert [image["url"] for image in product["images"]] == ["https://img.test/ok.jpg"]
        assert [variant["id"] for variant in product["variants"]] == [good_variant["id"]]
        assert product["variants"][0]["mrpPaise"] == 50000  # defaults to the price

    def test_a_skipped_image_or_variant_is_logged_with_its_product(
        self, graphql: GraphQL, firebase: FirebaseKit, production_log: io.StringIO
    ) -> None:
        item = CatalogItemFactory.create(images=["not an image"], variants=["nope"])
        look_at(graphql, firebase, item.pk)
        lines = [json.loads(text) for text in production_log.getvalue().splitlines()]
        skipped = sorted(
            (line["event"], line.get("product_id"))
            for line in lines
            if line["event"].startswith("skipping a malformed")
        )
        assert skipped == [
            ("skipping a malformed image", str(item.pk)),
            ("skipping a malformed variant", str(item.pk)),
        ]


@pytest.mark.usefixtures("firebase")
class TestShareUrl:
    QUERY = "query ($id: UUID!) { product(id: $id) { shareUrl } }"

    def test_a_product_link_is_the_website_then_a_readable_slug_and_the_id(
        self, graphql: GraphQL, firebase: FirebaseKit, settings: Any
    ) -> None:
        settings.PUBLIC_WEB_BASE_URL = "https://web.example.test"
        item = VendorCatalogItemFactory.create(title="Block-Print Kurta (Blue)")
        token = firebase.token()
        graphql("mutation { startSession { id } }", token=token)
        body = graphql(self.QUERY, {"id": str(item.pk)}, token=token)
        assert body["data"]["product"]["shareUrl"] == (
            f"https://web.example.test/p/block-print-kurta-blue--{item.pk}"
        )

    def test_the_id_in_a_shared_link_opens_the_public_preview(
        self, graphql: GraphQL, firebase: FirebaseKit
    ) -> None:
        item = CatalogItemFactory.create(title="Silk saree")
        token = firebase.token()
        graphql("mutation { startSession { id } }", token=token)
        url = graphql(self.QUERY, {"id": str(item.pk)}, token=token)["data"]["product"]["shareUrl"]
        product_id = url.rpartition("--")[2]
        response = Client().get(f"/api/v1/public/products/{product_id}")
        assert response.status_code == 200
        assert response.json()["title"] == "Silk saree"


class TestPublicPreview:
    @staticmethod
    def url(product_id: object) -> str:
        return f"/api/v1/public/products/{product_id}"

    def test_the_preview_needs_no_sign_in(self) -> None:
        item = VendorCatalogItemFactory.create(
            title="Block-print kurta",
            min_price_paise=129900,
            max_price_paise=129900,
            images=[{"url": "https://img.test/a.jpg", "position": 0}],
        )
        response = Client().get(self.url(item.pk))
        assert response.status_code == 200
        assert response.json() == {
            "title": "Block-print kurta",
            "vendor_name": "Asha Textiles",
            "price_paise": 129900,
            "image_url": "https://img.test/a.jpg",
        }

    def test_a_scraped_item_shows_its_brand_and_may_have_no_image(self) -> None:
        item = CatalogItemFactory.create(brand_name="Fabindia")
        body = Client().get(self.url(item.pk)).json()
        assert (body["vendor_name"], body["image_url"]) == ("Fabindia", None)

    def test_a_hidden_or_unknown_item_is_a_plain_404(self) -> None:
        hidden = CatalogItemFactory.create(status=CatalogItem.Status.HIDDEN)
        for wanted in (hidden.pk, uuid.uuid4()):
            response = Client().get(self.url(wanted))
            assert response.status_code == 404
            assert response.json() == {"detail": "not_found"}

    def test_something_that_is_not_an_id_is_refused(self) -> None:
        assert Client().get(self.url("not-a-uuid")).status_code == 422

    @pytest.mark.usefixtures("rate_limits")
    def test_the_preview_is_rate_limited_per_address(self) -> None:
        from shazlo.catalog.apis import PRODUCT_PREVIEW_PER_IP

        client, wanted = Client(), self.url(uuid.uuid4())
        for _ in range(PRODUCT_PREVIEW_PER_IP.limit):
            assert client.get(wanted).status_code == 404
        refused = client.get(wanted)
        assert refused.status_code == 429
        assert int(refused["Retry-After"]) >= 1
        other = Client(REMOTE_ADDR="198.51.100.7")  # someone else is not held back
        assert other.get(wanted).status_code == 404
