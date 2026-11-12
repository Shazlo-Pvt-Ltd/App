"""Catalog reads: product_get and product_list (with filters).

Only approved items are ever shown. The feed goes one step further and shows only items that
also have an embedding (`feed_eligible`), which `product_list` enforces.
"""

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from django.conf import settings
from django.db.models import Q, QuerySet
from django.db.models.functions import Lower

from shazlo.catalog.models import CatalogItem
from shazlo.integrations.modal import current_model_version

# The publish event queues the embedding itself, so the sweep leaves a product alone for a while
# before deciding that event was lost.
EMBEDDING_GRACE = timedelta(minutes=10)
# After the job gives up on a product, how long the sweep waits before trying it again.
EMBEDDING_RETRY_AFTER = timedelta(hours=24)


@dataclass(frozen=True)
class ProductFilters:
    """What a shopper can narrow the catalog by. An empty or missing value means "any"."""

    gender: str | None = None
    min_price_paise: int | None = None
    max_price_paise: int | None = None
    fabrics: Sequence[str] = ()
    categories: Sequence[str] = ()  # category slugs
    vendor_ids: Sequence[uuid.UUID] = ()
    source: str | None = None  # "vendor" or "scraped"


def product_get(product_id: uuid.UUID) -> CatalogItem | None:
    """One approved item, or None. A hidden item looks exactly like one that does not exist."""
    return CatalogItem.objects.filter(pk=product_id, status=CatalogItem.Status.APPROVED).first()


def product_list(filters: ProductFilters | None = None) -> QuerySet[CatalogItem]:
    """Items that can appear in the feed (approved, with an embedding) and match the filters.

    - gender: an item for "unisex" matches a women's or a men's search too.
    - price: an item matches when any part of its price range falls inside the asked range
      (its lowest price is at most the ceiling, and its highest is at least the floor).
    - fabrics: compared ignoring case.
    Several values in one filter mean "any of these"; different filters all must match.
    Ordered newest first, which is only a stable default: the feed ranks by similarity.
    """
    filters = filters or ProductFilters()
    items = CatalogItem.objects.filter(feed_eligible=True, status=CatalogItem.Status.APPROVED)
    if filters.gender:
        items = items.filter(Q(gender=filters.gender) | Q(gender=CatalogItem.Gender.UNISEX))
    if filters.min_price_paise is not None:
        items = items.filter(max_price_paise__gte=filters.min_price_paise)
    if filters.max_price_paise is not None:
        items = items.filter(min_price_paise__lte=filters.max_price_paise)
    if filters.fabrics:
        items = items.alias(fabric_lower=Lower("fabric")).filter(
            fabric_lower__in=[fabric.strip().lower() for fabric in filters.fabrics]
        )
    if filters.categories:
        items = items.filter(category_slug__in=filters.categories)
    if filters.vendor_ids:
        items = items.filter(vendor_id__in=filters.vendor_ids)
    if filters.source:
        items = items.filter(source=filters.source)
    return items.order_by("-created_at", "id")


def embedding_candidates(now: datetime, limit: int) -> list[CatalogItem]:
    """Approved products whose embedding is missing or due a redo, oldest first.

    Due a redo means the vector came from the stand-in or an older model. That is only checked
    while the real service is on: with it off, every vector is a stand-in and there is nothing
    better to replace it with (and the demo data keeps its hand-made vectors).
    Left out: products touched in the last few minutes (their own event is still working), and
    products the job gave up on within the last day.
    """
    needs_embedding = Q(feed_eligible=False)
    if settings.USE_MODAL:
        needs_embedding |= ~Q(embedding__model_version=current_model_version())
    items = (
        CatalogItem.objects.filter(
            status=CatalogItem.Status.APPROVED, updated_at__lte=now - EMBEDDING_GRACE
        )
        .filter(needs_embedding)
        .filter(
            Q(embedding_failed_at__isnull=True)
            | Q(embedding_failed_at__lte=now - EMBEDDING_RETRY_AFTER)
        )
        .order_by("updated_at", "id")
    )
    return list(items[:limit])
