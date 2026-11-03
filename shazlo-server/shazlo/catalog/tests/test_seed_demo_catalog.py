"""seed_demo_catalog: a repeatable demo catalog for trying the API by hand."""

import uuid
from io import StringIO

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from shazlo.catalog.graphql import variants_of
from shazlo.catalog.management.commands.seed_demo_catalog import demo_id, variant_id
from shazlo.catalog.models import CatalogItem, ProductEmbedding
from shazlo.catalog.selectors import product_list
from shazlo.catalog.tests.factories import CatalogItemFactory

pytestmark = pytest.mark.django_db


def seed(*args: str) -> str:
    out = StringIO()
    call_command("seed_demo_catalog", "--allow-non-debug", *args, stdout=out)
    return out.getvalue()


def test_it_refuses_to_run_with_debug_off() -> None:
    with pytest.raises(CommandError, match="DEBUG off"):
        call_command("seed_demo_catalog", stdout=StringIO())
    assert CatalogItem.objects.count() == 0


def test_the_count_is_checked() -> None:
    with pytest.raises(CommandError, match="--count"):
        seed("--count", "2")
    assert CatalogItem.objects.count() == 0


def test_every_demo_product_can_appear_in_the_feed() -> None:
    seed("--count", "30")
    assert CatalogItem.objects.count() == 30
    assert ProductEmbedding.objects.count() == 30
    assert product_list().count() == 30  # approved, eligible and embedded
    assert len({i.category_slug for i in CatalogItem.objects.all()}) == 6


def test_running_it_twice_changes_nothing_and_keeps_the_ids() -> None:
    seed("--count", "20")
    before = {i.pk: (i.title, i.variants) for i in CatalogItem.objects.all()}
    seed("--count", "20")
    assert {i.pk: (i.title, i.variants) for i in CatalogItem.objects.all()} == before
    assert ProductEmbedding.objects.count() == 20


def test_the_three_fixed_products_have_the_ids_the_collection_uses() -> None:
    seed("--count", "10")
    single = CatalogItem.objects.get(pk=demo_id("single"))
    sized = CatalogItem.objects.get(pk=demo_id("sized"))
    scraped = CatalogItem.objects.get(pk=demo_id("scraped"))
    assert [v.id for v in variants_of(single)] == [variant_id("single", "M")]
    assert [v.size for v in variants_of(sized)] == ["S", "M", "L"]
    assert single.source == sized.source == CatalogItem.Source.VENDOR
    assert single.vendor_id is not None and sized.vendor_id is not None
    assert scraped.source == CatalogItem.Source.SCRAPED and scraped.vendor_id is None
    assert scraped.external_url


def test_reset_removes_only_the_demo_products() -> None:
    real = CatalogItemFactory.create()
    seed("--count", "10")
    assert CatalogItem.objects.count() == 11
    out = seed("--count", "5", "--reset")
    assert CatalogItem.objects.count() == 6
    assert CatalogItem.objects.filter(pk=real.pk).exists()
    assert "Removed" in out


def test_the_printed_ids_match_the_rows() -> None:
    out = seed("--count", "10")
    for key in ("single", "sized", "scraped"):
        assert str(demo_id(key)) in out
    assert isinstance(demo_id("single"), uuid.UUID)
