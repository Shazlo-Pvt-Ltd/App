# Fills the catalog's copy of stock (catalog.VariantStock) from the stock rows that already exist.
# From here on the stock writes in orders/inventory.py keep it in step; without this, every
# product counted before the copy existed would look sold out and leave the feed.

from django.db import migrations

BATCH = 1000


def backfill(apps, schema_editor):
    Inventory = apps.get_model("orders", "Inventory")
    CatalogItem = apps.get_model("catalog", "CatalogItem")
    VariantStock = apps.get_model("catalog", "VariantStock")
    listed_by_product: dict = {}
    rows = []
    for stock in Inventory.objects.order_by("variant_id").iterator():
        if stock.product_id not in listed_by_product:
            variants = CatalogItem.objects.values_list("variants", flat=True).get(
                pk=stock.product_id
            )
            listed_by_product[stock.product_id] = {
                str(v.get("id")) for v in variants or [] if isinstance(v, dict)
            }
        rows.append(
            VariantStock(
                variant_id=stock.variant_id,
                product_id=stock.product_id,
                in_stock=stock.on_hand - stock.reserved > 0,
                listed=str(stock.variant_id) in listed_by_product[stock.product_id],
            )
        )
    VariantStock.objects.bulk_create(rows, batch_size=BATCH, ignore_conflicts=True)


def forget(apps, schema_editor):
    apps.get_model("catalog", "VariantStock").objects.all().delete()


class Migration(migrations.Migration):
    dependencies = [
        ("orders", "0010_order_history_in_order"),
        ("catalog", "0009_variant_stock"),
    ]

    operations = [migrations.RunPython(backfill, forget)]
