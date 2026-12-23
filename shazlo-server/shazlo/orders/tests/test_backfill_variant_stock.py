"""The migration that fills catalog.VariantStock from the stock rows counted before it existed."""

import importlib
import uuid

import pytest
from django.apps import apps

from shazlo.catalog.models import VariantStock
from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.orders.tests.factories import InventoryFactory

pytestmark = pytest.mark.django_db

migration = importlib.import_module("shazlo.orders.migrations.0011_backfill_variant_stock")


def test_existing_stock_is_copied_with_what_is_sellable_and_what_is_still_listed() -> None:
    listed, dropped = variant(), variant()
    product = VendorCatalogItemFactory.create(variants=[listed])
    plenty = InventoryFactory.create(variant_id=uuid.UUID(listed["id"]), product=product, on_hand=3)
    gone = InventoryFactory.create(
        variant_id=uuid.UUID(dropped["id"]), product=product, on_hand=2, reserved=2
    )
    VariantStock.objects.all().delete()  # as before the copy existed

    migration.backfill(apps, None)

    copies = {row.variant_id: (row.in_stock, row.listed) for row in VariantStock.objects.all()}
    assert copies == {plenty.variant_id: (True, True), gone.variant_id: (False, False)}


def test_running_it_again_changes_nothing() -> None:
    InventoryFactory.create(on_hand=1)
    before = list(VariantStock.objects.values_list("variant_id", "in_stock", "listed"))
    migration.backfill(apps, None)
    assert list(VariantStock.objects.values_list("variant_id", "in_stock", "listed")) == before
