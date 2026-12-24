"""seed_demo_catalog: a repeatable demo catalog for trying the API by hand."""

import uuid
from io import StringIO

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from shazlo.api.management.commands.seed_demo_catalog import demo_id, variant_id
from shazlo.catalog.graphql import variants_of
from shazlo.catalog.models import CatalogItem, ProductEmbedding, ProductRating
from shazlo.catalog.selectors import is_buyable, product_list, size_charts_of, stores_list
from shazlo.catalog.tests.factories import CatalogItemFactory
from shazlo.orders.models import Inventory
from shazlo.reviews.models import Review
from shazlo.reviews.selectors import product_reviews
from shazlo.reviews.services import review_decide, review_submit
from shazlo.users.tests.factories import UserFactory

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


def test_every_demo_product_in_the_feed_can_be_bought() -> None:
    seed("--count", "30")
    assert CatalogItem.objects.count() == 30
    assert ProductEmbedding.objects.count() == 30
    in_feed = list(product_list())  # approved, eligible and embedded
    assert len(in_feed) == 29  # all but the link-out one
    assert all(is_buyable(item) for item in in_feed)
    assert demo_id("scraped") not in {item.pk for item in in_feed}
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


def test_every_vendor_variant_has_stock_and_link_out_products_have_none() -> None:
    seed("--count", "30")
    vendor_variants = sum(
        len(variants_of(item))
        for item in CatalogItem.objects.filter(source=CatalogItem.Source.VENDOR)
    )
    assert Inventory.objects.count() == vendor_variants
    assert not Inventory.objects.filter(product__source=CatalogItem.Source.SCRAPED).exists()


def test_the_fixed_products_have_the_stock_the_manual_tests_rely_on() -> None:
    seed("--count", "10")
    on_hand = {
        (key, size): Inventory.objects.get(pk=variant_id(key, size)).on_hand
        for key, size in [("single", "M"), ("sized", "S"), ("sized", "M"), ("sized", "L")]
    }
    assert on_hand == {("single", "M"): 5, ("sized", "S"): 2, ("sized", "M"): 5, ("sized", "L"): 0}


def test_running_it_again_does_not_undo_live_stock() -> None:
    seed("--count", "10")
    Inventory.objects.filter(pk=variant_id("single", "M")).update(on_hand=5, reserved=3)
    seed("--count", "10")
    row = Inventory.objects.get(pk=variant_id("single", "M"))
    assert (row.on_hand, row.reserved) == (5, 3)


def test_reset_removes_the_demo_stock_with_the_demo_products() -> None:
    seed("--count", "10")
    seed("--count", "3", "--reset")
    assert (
        Inventory.objects.filter(product__attributes__demo=True).count()
        == Inventory.objects.count()
    )
    assert Inventory.objects.count() <= 5  # only the three fixed products' variants


def test_every_demo_product_has_reviews_and_a_rating_to_show() -> None:
    seed("--count", "10")
    for item in CatalogItem.objects.all():
        shown = product_reviews(item.pk)
        assert len(shown) >= 3
        assert all(review.author_first_name and review.body for review in shown)
        rating = ProductRating.objects.get(product=item)
        assert (rating.rating_count, rating.rating_sum) == (
            len(shown),
            sum(review.rating for review in shown),
        )


def test_running_it_again_adds_no_reviews() -> None:
    seed("--count", "10")
    before = set(Review.objects.values_list("pk", "rating", "status"))
    seed("--count", "10")
    assert set(Review.objects.values_list("pk", "rating", "status")) == before


def test_reset_leaves_no_demo_review_without_its_product() -> None:
    seed("--count", "10")
    seed("--count", "3", "--reset")
    assert set(Review.objects.values_list("product_id", flat=True)) == set(
        CatalogItem.objects.values_list("pk", flat=True)
    )
    assert ProductRating.objects.count() == 3


def test_reset_keeps_a_rating_in_step_with_the_reviews_shown() -> None:
    """A tester may have reviewed a demo product. The review went uncounted after a reset."""
    seed("--count", "3")
    product_id = demo_id("single")
    tester = UserFactory.create()
    review = review_submit(
        tester, order_item_id=demo_id("tester"), product_id=product_id, rating=5, body="Good"
    )
    review_decide(review.pk, approve=True, by=tester)

    seed("--count", "3", "--reset")

    shown = product_reviews(product_id)
    rating = ProductRating.objects.get(product_id=product_id)
    assert rating.rating_count == len(shown)
    assert rating.rating_sum == sum(review.rating for review in shown)


def test_vendor_products_name_a_size_chart_their_brand_has_and_sarees_none() -> None:
    seed("--count", "30")
    for item in CatalogItem.objects.filter(source=CatalogItem.Source.VENDOR):
        assert item.vendor_id is not None
        group = item.attributes.get("size_group")
        if item.category_slug == "sarees":
            assert group is None
        else:
            assert group in size_charts_of([item.vendor_id])[item.vendor_id]
    assert len(stores_list()) >= 3
