"""GET /internal/v1/versions?aggregate_type=...: the vendor portal's nightly reconciliation, signed
the portal's way (contracts/publishing/README.md section 2). The same path also answers Core's own
reconciliation of orders and stock (test_internal_reconcile.py); the signing decides which."""

import uuid
from typing import Any

import pytest
from django.test import Client

from shazlo.api.tests.internal_support import command, published_headers
from shazlo.catalog.models import BrandProfile, CatalogItem, ProductTombstone, VendorState
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("internal_secret")]

URL = "/internal/v1/versions"


def portal_asks(client: Client, query: str, **header_changes: Any) -> Any:
    """A GET signed the portal's way: over its method, path and query, and the empty body."""
    signed: dict[str, Any] = {"method": "GET", "path": URL, "query": query} | header_changes
    return client.get(f"{URL}?{query}", **published_headers(b"", **signed))


def held(response: Any) -> list[tuple[str, int, str]]:
    assert response.status_code == 200, response.content
    return [(i["aggregate_id"], i["version"], i["state"]) for i in response.json()["items"]]


def field_refused(response: Any) -> list[str]:
    assert response.status_code == 422, response.content
    return list(response.json()["extra"]["fields"])


def test_products_are_listed_with_their_version_and_whether_they_are_published(
    client: Client,
) -> None:
    shown = VendorCatalogItemFactory.create(version=3)
    waiting = VendorCatalogItemFactory.create(version=2, status=CatalogItem.Status.AWAITING_PROFILE)
    hidden = VendorCatalogItemFactory.create(version=5, status=CatalogItem.Status.HIDDEN)
    CatalogItemFactory.create()  # a scraped item is not the portal's: not listed
    never_held = ProductTombstone.objects.create(product_id=uuid.uuid4(), version=4)
    expected = sorted(
        [
            (str(shown.pk), 3, "published"),
            (str(waiting.pk), 2, "published"),  # published by the portal, waiting on its profile
            (str(hidden.pk), 5, "unpublished"),
        ]
    ) + [(str(never_held.product_id), 4, "unpublished")]
    assert held(portal_asks(client, "aggregate_type=product")) == expected


def test_brand_profiles_are_listed_only_once_core_has_heard_of_them(client: Client) -> None:
    published = BrandProfile.objects.create(
        vendor_id=uuid.uuid4(), published=True, slug="a", brand_name="A", version=2
    )
    withdrawn = BrandProfile.objects.create(vendor_id=uuid.uuid4(), published=False, version=3)
    BrandProfile.objects.create(vendor_id=uuid.uuid4())  # version 0: nothing heard yet
    assert held(portal_asks(client, "aggregate_type=brand_profile")) == sorted(
        [(str(published.pk), 2, "published"), (str(withdrawn.pk), 3, "unpublished")]
    )


def test_vendors_are_listed_by_their_last_status_event(client: Client) -> None:
    heard = VendorState.objects.create(
        vendor_id=uuid.uuid4(), status_version=4, commission_version=9
    )
    VendorState.objects.create(vendor_id=uuid.uuid4(), commission_version=2)  # no status event yet
    assert held(portal_asks(client, "aggregate_type=vendor")) == [(str(heard.pk), 4, "published")]


def test_pages_follow_on_through_products_and_remembered_unpublishes_without_repeats(
    client: Client,
) -> None:
    products = [VendorCatalogItemFactory.create() for _ in range(3)]
    tombstones = [
        ProductTombstone.objects.create(product_id=uuid.uuid4(), version=1) for _ in range(2)
    ]
    seen: list[str] = []
    query = "aggregate_type=product&limit=2"
    while True:
        response = portal_asks(client, query)
        body = response.json()
        seen += [item["aggregate_id"] for item in body["items"]]
        if body["next_cursor"] is None:
            break
        assert len(body["items"]) == 2
        query = f"aggregate_type=product&limit=2&cursor={body['next_cursor']}"
    expected = sorted(str(p.pk) for p in products) + sorted(str(t.product_id) for t in tombstones)
    assert seen == expected


def test_the_page_size_is_200_unless_asked(client: Client) -> None:
    for _ in range(3):
        VendorCatalogItemFactory.create()
    body = portal_asks(client, "aggregate_type=product").json()
    assert (len(body["items"]), body["next_cursor"]) == (3, None)


def test_the_portal_must_name_an_aggregate_type_and_may_not_use_kind(client: Client) -> None:
    assert field_refused(portal_asks(client, "")) == ["aggregate_type"]
    assert field_refused(portal_asks(client, "aggregate_type=product&kind=order")) == ["kind"]


@pytest.mark.parametrize(
    "query",
    ["aggregate_type=orders", "aggregate_type=product&limit=0", "aggregate_type=product&limit=501"],
)
def test_an_unknown_type_or_a_limit_out_of_range_is_refused(client: Client, query: str) -> None:
    assert portal_asks(client, query).status_code == 422


@pytest.mark.parametrize("cursor", ["nope", "eyJwYXJ0IjogOSwgImlkIjogIngifQ", "W10"])
def test_a_cursor_this_api_did_not_hand_out_is_refused(client: Client, cursor: str) -> None:
    assert field_refused(portal_asks(client, f"aggregate_type=product&cursor={cursor}")) == [
        "cursor"
    ]


def test_cores_own_caller_may_not_use_the_portals_parameters(client: Client) -> None:
    """The commands caller reconciles orders and stock; a portal parameter from it is a mistake."""
    response = command(client, "GET", f"{URL}?aggregate_type=product", actor=None)
    assert field_refused(response) == ["aggregate_type"]
    assert command(client, "GET", URL, actor=None).status_code == 200  # its own call still works


def test_a_captured_reconciliation_is_good_only_for_the_page_it_asked_for(client: Client) -> None:
    captured = published_headers(b"", method="GET", path=URL, query="aggregate_type=product")
    assert client.get(f"{URL}?aggregate_type=product", **captured).status_code == 200
    assert client.get(f"{URL}?aggregate_type=vendor", **captured).status_code == 401


@pytest.mark.parametrize(
    "changes",
    [{"key_id": "k9"}, {"secret": "x" * 40}, {"timestamp": 1}, {"signature": "v2=" + "0" * 64}],
)
def test_a_badly_signed_reconciliation_is_refused(client: Client, changes: dict[str, Any]) -> None:
    response = portal_asks(client, "aggregate_type=product", **changes)
    assert response.status_code == 401
    assert response.json() == {"message": "Unauthenticated", "extra": {"code": "unauthenticated"}}
