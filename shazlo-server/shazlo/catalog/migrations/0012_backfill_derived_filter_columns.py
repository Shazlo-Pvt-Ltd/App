# Fills the discount and colour-family columns of the products that existed before them. From here
# on CatalogItem.save() keeps them in step with `variants`. Historical models have no custom save(),
# so the same pure functions are called here.

from django.db import migrations

from shazlo.catalog.derive import color_families, max_discount_bps

BATCH = 500


def backfill(apps, schema_editor):
    CatalogItem = apps.get_model("catalog", "CatalogItem")
    changed = []
    for item in CatalogItem.objects.only("id", "variants").iterator(chunk_size=BATCH):
        variants = [v for v in item.variants or [] if isinstance(v, dict)]
        item.max_discount_bps = max_discount_bps(variants)
        item.color_families = color_families(str(v["color"]) for v in variants if v.get("color"))
        changed.append(item)
        if len(changed) == BATCH:
            CatalogItem.objects.bulk_update(changed, ["max_discount_bps", "color_families"])
            changed = []
    CatalogItem.objects.bulk_update(changed, ["max_discount_bps", "color_families"])


class Migration(migrations.Migration):
    dependencies = [("catalog", "0011_derived_filter_columns")]

    operations = [migrations.RunPython(backfill, migrations.RunPython.noop)]
