"""The catalog's copy of "can it be bought" (catalog.VariantStock) follows every stock change.

Stock lives in orders.Inventory; the catalog cannot read it, so orders/inventory.py writes the
copy in the same transaction whenever a variant's available count crosses zero.
"""

import uuid
from typing import Any

import pytest
from django.db import transaction

from shazlo.catalog.models import VariantStock
from shazlo.catalog.tests.factories import VendorCatalogItemFactory, variant
from shazlo.orders.inventory import (
    stock_commit,
    stock_lock,
    stock_release,
    stock_reserve,
    stock_restock,
    stock_set,
)
from shazlo.orders.tests.factories import OrderFactory

pytestmark = pytest.mark.django_db


def vendor_variant() -> tuple[Any, uuid.UUID]:
    v = variant()
    return VendorCatalogItemFactory.create(variants=[v]), uuid.UUID(v["id"])


def copy_of(variant_id: uuid.UUID) -> VariantStock | None:
    return VariantStock.objects.filter(pk=variant_id).first()


def in_stock(variant_id: uuid.UUID) -> bool:
    return VariantStock.objects.get(pk=variant_id).in_stock


def reserve(variant_id: uuid.UUID, quantity: int) -> Any:
    order = OrderFactory.create()
    with transaction.atomic():
        stock_reserve(order, {variant_id: quantity}, stock_lock([variant_id]))
    return order


def test_a_first_count_with_units_marks_the_variant_buyable() -> None:
    product, variant_id = vendor_variant()
    stock_set(variant_id, 3)
    copy = copy_of(variant_id)
    assert copy is not None
    assert (copy.product_id, copy.in_stock, copy.listed) == (product.pk, True, True)


def test_a_first_count_of_zero_marks_it_sold_out() -> None:
    _, variant_id = vendor_variant()
    stock_set(variant_id, 0)
    assert in_stock(variant_id) is False


def test_reserving_the_last_unit_marks_it_sold_out_and_a_release_brings_it_back() -> None:
    _, variant_id = vendor_variant()
    stock_set(variant_id, 1)
    order = reserve(variant_id, 1)
    assert in_stock(variant_id) is False
    stock_release(order)
    assert in_stock(variant_id) is True


def test_shipping_the_last_unit_keeps_it_sold_out_and_a_return_restocks_it() -> None:
    _, variant_id = vendor_variant()
    stock_set(variant_id, 1)
    stock_commit(reserve(variant_id, 1))
    assert in_stock(variant_id) is False
    stock_restock({variant_id: 1})
    assert in_stock(variant_id) is True


def test_a_vendor_setting_the_count_to_zero_and_back_follows_along() -> None:
    _, variant_id = vendor_variant()
    stock_set(variant_id, 4)
    stock_set(variant_id, 0)
    assert in_stock(variant_id) is False
    stock_set(variant_id, 2)
    assert in_stock(variant_id) is True


def test_a_change_that_leaves_units_to_sell_does_not_rewrite_the_copy() -> None:
    """Written only when the answer changes, so a busy variant is not rewritten per order."""
    _, variant_id = vendor_variant()
    stock_set(variant_id, 5)
    written_at = VariantStock.objects.get(pk=variant_id).updated_at
    reserve(variant_id, 2)
    stock_set(variant_id, 9)
    assert VariantStock.objects.get(pk=variant_id).updated_at == written_at


def test_a_stock_change_that_is_rolled_back_leaves_the_copy_as_it_was() -> None:
    _, variant_id = vendor_variant()
    stock_set(variant_id, 1)
    with pytest.raises(RuntimeError), transaction.atomic():
        stock_set(variant_id, 0)
        raise RuntimeError("the surrounding work failed")
    assert in_stock(variant_id) is True
