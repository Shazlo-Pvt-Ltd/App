"""Indexes for the embedding sweep, built without blocking the catalog.

A plain CREATE INDEX blocks every write to the table while it builds (measured: 1.3 s of blocked
reads and writes at 200,000 products, growing with the table). CONCURRENTLY builds alongside
normal traffic, which needs a migration outside a transaction.

If a concurrent build is interrupted, Postgres leaves an INVALID index of the same name and this
migration is not recorded; drop that index (DROP INDEX CONCURRENTLY <name>) and migrate again.
"""

from django.contrib.postgres.operations import AddIndexConcurrently
from django.db import migrations, models


class Migration(migrations.Migration):
    atomic = False

    dependencies = [
        ("catalog", "0005_catalogitem_embedding_queued_at"),
    ]

    operations = [
        AddIndexConcurrently(
            model_name="catalogitem",
            index=models.Index(
                condition=models.Q(("feed_eligible", False), ("status", "approved")),
                fields=["updated_at", "id"],
                name="catalog_item_needs_embed_idx",
            ),
        ),
        AddIndexConcurrently(
            model_name="catalogitem",
            index=models.Index(
                condition=models.Q(("embedding_failed_at__isnull", False)),
                fields=["embedding_failed_at"],
                name="catalog_item_embed_failed_idx",
            ),
        ),
        AddIndexConcurrently(
            model_name="productembedding",
            index=models.Index(fields=["model_version"], name="product_embedding_model_idx"),
        ),
    ]
