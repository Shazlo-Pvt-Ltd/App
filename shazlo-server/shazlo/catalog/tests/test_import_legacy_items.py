"""manage.py import_legacy_items against a table like the old backend's (0034 there)."""

import csv
import json
import uuid
from collections.abc import Callable, Iterator
from io import StringIO
from pathlib import Path
from typing import Any

import psycopg
import pytest
from django.core.management import CommandError, call_command
from django.db import connection

from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.tests.factories import CatalogItemFactory, VendorCatalogItemFactory, unit_vector
from shazlo.integrations.modal import MODEL_VERSION

pytestmark = pytest.mark.django_db

PHOTO = "https://res.cloudinary.com/shazlo/image/upload/v1/{}.jpg"
Add = Callable[..., uuid.UUID]


@pytest.fixture
def old_db(monkeypatch: pytest.MonkeyPatch) -> Iterator[psycopg.Connection[Any]]:
    """The old table, in a schema of its own in the test database."""
    params = connection.get_connection_params()
    names = ("host", "port", "dbname", "user", "password")
    dsn = psycopg.conninfo.make_conninfo(
        **{name: params[name] for name in names if params.get(name)}
    )
    with psycopg.connect(dsn, autocommit=True) as old:
        old.execute("DROP SCHEMA IF EXISTS old_backend CASCADE")
        old.execute("CREATE SCHEMA old_backend")
        old.execute("SET search_path TO old_backend")
        old.execute(
            "CREATE TABLE api_item (item_id uuid PRIMARY KEY, title varchar(255) NOT NULL,"
            " store varchar(255) NOT NULL, price varchar(255) NOT NULL,"
            " price_value double precision, gender varchar(255), image_url varchar(200) NOT NULL,"
            " images jsonb, product_link varchar(200), product_category varchar(100),"
            " embedding jsonb, brand_id_id uuid, stock_quant varchar(5))"
        )
        options = "-c search_path=old_backend"
        monkeypatch.setenv(
            "LEGACY_DATABASE_URL", psycopg.conninfo.make_conninfo(dsn, options=options)
        )
        yield old
        old.execute("DROP SCHEMA old_backend CASCADE")


@pytest.fixture
def add(old_db: psycopg.Connection[Any]) -> Add:
    def add_row(**changes: Any) -> uuid.UUID:
        item_id = uuid.uuid4()
        row = {
            "item_id": item_id,
            "title": "Crew Neck Cardigan",
            "store": "MnS",
            "price": "₹2,999.00",
            "price_value": 2999.0,
            "gender": "",
            "image_url": PHOTO.format(item_id),
            "images": json.dumps([PHOTO.format(item_id)]),
            "product_link": "https://www.example.com/cardigan",
            "product_category": "tops",
            "embedding": json.dumps(unit_vector(3)),
            "brand_id_id": None,
            **changes,
        }
        names = ", ".join(row)
        marks = ", ".join(["%s"] * len(row))
        old_db.execute(f"INSERT INTO api_item ({names}) VALUES ({marks})", list(row.values()))  # type: ignore[arg-type]  # noqa: S608
        return item_id

    return add_row


def run(*args: str) -> str:
    out = StringIO()
    call_command("import_legacy_items", *args, stdout=out)
    return out.getvalue()


def test_items_arrive_and_are_in_the_feed(add: Add) -> None:
    first = add()
    second = add(gender="men", price="RS. 5,900.00", price_value=None)
    report = run()

    item = CatalogItem.objects.get(pk=first)
    assert (item.source, item.status, item.feed_eligible) == ("scraped", "approved", True)
    assert (item.gender, item.min_price_paise) == ("women", 299900)
    assert CatalogItem.objects.get(pk=second).min_price_paise == 590000
    vector = ProductEmbedding.objects.get(pk=first)
    assert vector.model_version == MODEL_VERSION
    assert vector.source_image_url == PHOTO.format(first)
    assert list(vector.embedding) == unit_vector(3)
    assert "2 items in the old database" in report
    assert "2 imported: 2 new, 0 changed, 0 as they were" in report
    assert "2 of 2 are in Core as they should be" in report


def test_every_old_item_is_accounted_for(add: Add, tmp_path: Path) -> None:
    add()
    no_vector = add(embedding=json.dumps([0.5] * 128))
    unpriced = add(title="Unpriced", price="", price_value=None)
    owned = add(title="Owned", brand_id_id=uuid.uuid4())
    rejects = tmp_path / "left-out.csv"
    report = run("--left-out", str(rejects))

    assert "4 items in the old database" in report
    assert "2 imported" in report
    assert "2 left out" in report
    assert "1  no price" in report
    assert "1  a brand's own item" in report
    assert "1  embedding skipped" in report
    assert not CatalogItem.objects.get(pk=no_vector).feed_eligible  # the sweep makes a new one
    rows = list(csv.DictReader(rejects.open(encoding="utf-8")))
    assert {(row["item_id"], row["title"]) for row in rows} == {
        (str(unpriced), "Unpriced"),
        (str(owned), "Owned"),
    }


def test_running_it_again_changes_nothing(add: Add) -> None:
    item_id = add()
    run()
    before = CatalogItem.objects.get(pk=item_id)
    made = ProductEmbedding.objects.get(pk=item_id).updated_at
    assert "1 imported: 0 new, 0 changed, 1 as they were" in run()
    after = CatalogItem.objects.get(pk=item_id)
    assert after.updated_at == before.updated_at
    assert after.variants == before.variants
    assert ProductEmbedding.objects.get(pk=item_id).updated_at == made


def test_running_it_again_brings_changes_and_respects_what_core_decided(
    add: Add, old_db: psycopg.Connection[Any]
) -> None:
    item_id = add()
    run()
    CatalogItem.objects.filter(pk=item_id).update(status="hidden", feed_eligible=False)
    old_db.execute("UPDATE api_item SET price = '₹1,499', price_value = 1499")
    assert "0 new, 1 changed" in run()
    item = CatalogItem.objects.get(pk=item_id)
    assert item.min_price_paise == 149900
    assert (item.status, item.feed_eligible) == ("hidden", False)  # an admin hid it


def test_a_new_photo_needs_its_own_vector(add: Add, old_db: psycopg.Connection[Any]) -> None:
    item_id = add()
    run()
    # Embedded again by Core meanwhile: the old vector must not come back over it.
    ProductEmbedding.objects.filter(pk=item_id).update(embedding=unit_vector(9))
    run()
    assert list(ProductEmbedding.objects.get(pk=item_id).embedding) == unit_vector(9)

    new_photo = PHOTO.format("new")
    old_db.execute(
        "UPDATE api_item SET image_url = %s, images = NULL, embedding = NULL", [new_photo]
    )
    run()
    assert not CatalogItem.objects.get(pk=item_id).feed_eligible
    old_db.execute("UPDATE api_item SET embedding = %s", [json.dumps(unit_vector(5))])
    run()
    assert CatalogItem.objects.get(pk=item_id).feed_eligible
    assert list(ProductEmbedding.objects.get(pk=item_id).embedding) == unit_vector(5)


def test_a_dry_run_reports_and_writes_nothing(add: Add) -> None:
    add()
    report = run("--dry-run")
    assert "1 imported: 1 new" in report
    assert "Nothing was written" in report
    assert not CatalogItem.objects.exists()


def test_a_vendors_product_is_never_overwritten(add: Add) -> None:
    item_id = add()
    CatalogItemFactory.create(
        pk=item_id, source="vendor", vendor_id=uuid.uuid4(), title="The vendor's"
    )
    report = run()
    assert "1  the id belongs to a vendor's product in Core" in report
    assert CatalogItem.objects.get(pk=item_id).title == "The vendor's"


def test_shops_for_links_without_one(add: Add) -> None:
    item_id = add(product_link="/cardigan/p/P1.html")
    assert "1  no link to the shop" in run("--dry-run")
    run("--site", "MnS=https://shop.example")
    assert (
        CatalogItem.objects.get(pk=item_id).external_url
        == "https://shop.example/cardigan/p/P1.html"
    )
    for bad in ("MnS", "MnS=shop.example", "=https://shop.example"):
        with pytest.raises(CommandError, match="--site"):
            run("--site", bad)


def test_the_old_database_is_only_read(add: Add, old_db: psycopg.Connection[Any]) -> None:
    add()
    old_db.execute(
        "CREATE FUNCTION old_backend.meddle() RETURNS uuid LANGUAGE plpgsql AS"
        " $$ BEGIN INSERT INTO old_backend.api_item (item_id, title, store, price, image_url)"
        " VALUES (gen_random_uuid(), '', '', '', ''); RETURN NULL; END $$"
    )
    old_db.execute("ALTER TABLE api_item RENAME TO real_item")
    old_db.execute(
        "CREATE VIEW api_item AS SELECT item_id, title, store, price, price_value, gender,"
        " image_url, images, product_link, product_category, embedding,"
        " old_backend.meddle() AS brand_id_id FROM real_item"
    )
    with pytest.raises(CommandError, match="read-only"):
        run()


def test_problems_with_the_old_database_are_said_plainly(
    old_db: psycopg.Connection[Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    old_db.execute("DROP TABLE api_item")
    with pytest.raises(CommandError, match="api_item"):
        run()
    monkeypatch.setenv("LEGACY_DATABASE_URL", "postgres://u:very-secret@127.0.0.1:1/x")
    with pytest.raises(CommandError) as refused:
        run()
    assert "very-secret" not in str(refused.value)
    monkeypatch.delenv("LEGACY_DATABASE_URL")
    with pytest.raises(CommandError, match="LEGACY_DATABASE_URL"):
        run()


@pytest.mark.parametrize("shown", [True, False])
def test_the_report_says_when_the_app_does_not_show_the_items(
    add: Add, settings: Any, shown: bool
) -> None:
    settings.SHOW_SCRAPED_PRODUCTS = shown
    add()
    assert ("The app does not show them" in run()) is not shown


def test_items_gone_from_the_old_database_are_reported_and_stay(
    add: Add, old_db: psycopg.Connection[Any]
) -> None:
    add()
    gone = add()
    VendorCatalogItemFactory.create()  # never came from there
    assert "not in the old database" not in run()
    old_db.execute("DELETE FROM api_item WHERE item_id = %s", [gone])
    assert "1 approved in Core are not in the old database" in run()
    assert CatalogItem.objects.get(pk=gone).status == CatalogItem.Status.APPROVED


def test_numbers_too_long_to_read_only_cost_the_item_its_vector(
    add: Add, old_db: psycopg.Connection[Any]
) -> None:
    long = add()
    old_db.execute(
        "UPDATE api_item SET embedding = ('[' || repeat('9', 5000) || ']')::jsonb,"
        " images = ('[' || repeat('9', 5000) || ']')::jsonb"
    )
    fine = add()
    report = run()
    assert "2 of 2 are in Core as they should be" in report
    assert "1  embedding skipped" in report
    assert not CatalogItem.objects.get(pk=long).feed_eligible
    assert CatalogItem.objects.get(pk=fine).feed_eligible


def test_nothing_is_kept_if_core_does_not_hold_what_it_should(
    add: Add, monkeypatch: pytest.MonkeyPatch
) -> None:
    first, _ = add(), add()
    real = CatalogItem.save

    def loses_one(self: CatalogItem, *args: Any, **kwargs: Any) -> None:
        real(self, *args, **kwargs)
        if self.pk == first:
            CatalogItem.objects.filter(pk=first).update(title="Something else")

    monkeypatch.setattr(CatalogItem, "save", loses_one)
    with pytest.raises(CommandError, match="Nothing was kept"):
        run()
    assert not CatalogItem.objects.exists()
