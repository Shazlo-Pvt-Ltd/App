"""The `product` query and the types it returns (docs/05-api-design.md section 3).

Images and variants are stored as JSON lists that are checked when items are written. Reading
is forgiving anyway: one malformed entry is skipped, it does not break the whole product.
"""

import uuid
from typing import Any

import strawberry
import structlog
from asgiref.sync import sync_to_async
from django.conf import settings
from strawberry.dataloader import DataLoader
from strawberry.types import Info

from shazlo.auth.context import request_loader
from shazlo.auth.permissions import IsAuthenticated
from shazlo.catalog.derive import product_share_path
from shazlo.catalog.events import SIZE_GROUP_MEASUREMENTS, sizes_for
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.ratings import shown_rating
from shazlo.catalog.selectors import (
    is_buyable,
    product_get,
    product_ratings,
    size_charts_of,
    variants_in_stock,
)

# structlog, not logging: production's JSON formatter drops stdlib `extra=` fields.
logger = structlog.get_logger(__name__)


@strawberry.type
class Vendor:
    id: uuid.UUID
    name: str


@strawberry.type
class ProductImage:
    url: str
    angle: str
    position: int


async def _load_in_stock(variant_ids: list[uuid.UUID]) -> list[bool]:
    found = await sync_to_async(variants_in_stock)(variant_ids)
    return [variant_id in found for variant_id in variant_ids]


def _in_stock_loader(info: Info) -> DataLoader[uuid.UUID, bool]:
    return request_loader(info, "catalog.in_stock", lambda: DataLoader(load_fn=_load_in_stock))


@strawberry.type
class Variant:
    id: uuid.UUID
    size: str | None
    color: str | None
    price_paise: int
    mrp_paise: int
    # Whether Core counts this variant's stock: true for a vendor's item, false for a scraped one.
    stock_tracked: strawberry.Private[bool]

    @strawberry.field
    async def in_stock(self, info: Info) -> bool | None:
        """Whether this size can be bought now. False when sold out or never counted. Null for a
        scraped item, whose stock is on the brand's own site. Every variant in one response is
        looked up in a single query."""
        if not self.stock_tracked:
            return None
        return await _in_stock_loader(info).load(self.id)


def images_of(item: CatalogItem) -> list[ProductImage]:
    images = []
    for position, raw in enumerate(item.images if isinstance(item.images, list) else []):
        if not isinstance(raw, dict) or not isinstance(raw.get("url"), str) or not raw["url"]:
            logger.warning("skipping a malformed image", product_id=str(item.pk))
            continue
        number = raw.get("position")
        images.append(
            ProductImage(
                url=raw["url"],
                angle=str(raw.get("angle") or ""),
                position=number if isinstance(number, int) else position,
            )
        )
    return sorted(images, key=lambda image: image.position)


def _variant(raw: Any, *, stock_tracked: bool) -> Variant | None:
    try:
        price = int(raw["price_paise"])
        mrp = int(raw.get("mrp_paise", price))
        return Variant(
            id=uuid.UUID(str(raw["id"])),
            size=raw.get("size") or None,
            color=raw.get("color") or None,
            price_paise=price,
            mrp_paise=mrp,
            stock_tracked=stock_tracked,
        )
    except (KeyError, TypeError, ValueError, AttributeError):
        return None


def _is_vendor_item(item: CatalogItem) -> bool:
    return item.source == CatalogItem.Source.VENDOR and item.vendor_id is not None


def variants_of(item: CatalogItem) -> list[Variant]:
    variants = []
    for raw in item.variants if isinstance(item.variants, list) else []:
        variant = _variant(raw, stock_tracked=_is_vendor_item(item))
        if variant is None:
            logger.warning("skipping a malformed variant", product_id=str(item.pk))
        else:
            variants.append(variant)
    return variants


@strawberry.type
class SizeChartRow:
    size: str
    values: list[float | None]  # in the order of `columns`; null when the brand left it blank


@strawberry.type
class SizeChart:
    """The brand's size guide for this kind of garment (the design's size guide sheet)."""

    size_group: str  # tops, bottoms, dresses or jackets: the app picks the diagram by it
    unit: str  # always "cm"
    columns: list[str]  # the measurements, for example waist, hip, inseam, length
    rows: list[SizeChartRow]  # in size order
    photo_url: str | None


async def _load_size_charts(vendor_ids: list[uuid.UUID]) -> list[dict[str, Any]]:
    found = await sync_to_async(size_charts_of)(vendor_ids)
    return [found.get(vendor_id, {}) for vendor_id in vendor_ids]


def _size_chart_loader(info: Info) -> DataLoader[uuid.UUID, dict[str, Any]]:
    return request_loader(
        info, "catalog.size_charts", lambda: DataLoader(load_fn=_load_size_charts)
    )


def _chart(group: str, stored: dict[str, Any]) -> SizeChart:
    columns = list(SIZE_GROUP_MEASUREMENTS[group])
    measurements: dict[str, dict[str, float | None]] = stored.get("measurements", {})
    sizes = [size for size in sizes_for(group) if size in measurements]
    return SizeChart(
        size_group=group,
        unit="cm",
        columns=columns,
        rows=[
            SizeChartRow(size=size, values=[measurements[size].get(name) for name in columns])
            for size in sizes
        ],
        photo_url=stored.get("photo_url") or None,
    )


@strawberry.type
class Rating:
    """The average of a product's approved reviews (1.0 to 5.0, one decimal) and how many."""

    average: float
    count: int


async def _load_ratings(product_ids: list[uuid.UUID]) -> list[tuple[int, int] | None]:
    found = await sync_to_async(product_ratings)(product_ids)
    return [found.get(product_id) for product_id in product_ids]


def _rating_loader(info: Info) -> DataLoader[uuid.UUID, tuple[int, int] | None]:
    return request_loader(info, "catalog.ratings", lambda: DataLoader(load_fn=_load_ratings))


@strawberry.type
class Product:
    id: uuid.UUID
    title: str
    description: str | None
    vendor: Vendor | None  # None for scraped items
    brand_name: str | None
    fabric: str | None
    gender: str
    images: list[ProductImage]
    variants: list[Variant]
    min_price_paise: int
    returnable: bool
    return_window_days: int
    # Only vendor items can be bought here; scraped items send the shopper to external_url. A
    # vendor's item is not buyable yet while the vendor's commission is unknown.
    buyable: bool
    external_url: str | None
    # The product's web link, to share: the website shows a preview and opens the app.
    share_url: str
    # Which brand's chart, and which of its charts: not in the schema.
    chart_vendor_id: strawberry.Private[uuid.UUID | None] = None
    chart_group: strawberry.Private[str | None] = None

    @strawberry.field
    async def size_chart(self, info: Info) -> SizeChart | None:
        """The size guide, when the product names its size group and its brand has that chart.
        Every product in one response is looked up in a single query."""
        if self.chart_vendor_id is None or self.chart_group not in SIZE_GROUP_MEASUREMENTS:
            return None
        charts = await _size_chart_loader(info).load(self.chart_vendor_id)
        stored = charts.get(self.chart_group)
        return _chart(self.chart_group, stored) if stored else None

    @strawberry.field
    async def rating(self, info: Info) -> Rating | None:
        """The rating from approved reviews, or null until there are enough of them
        (catalog/ratings.py). Every product in one response is looked up in a single query."""
        found = await _rating_loader(info).load(self.id)
        shown = shown_rating(*found) if found is not None else None
        return Rating(average=shown.average, count=shown.count) if shown is not None else None

    @staticmethod
    def from_item(item: CatalogItem) -> "Product":
        is_vendor_item = _is_vendor_item(item)
        return Product(
            id=item.pk,
            title=item.title,
            description=item.description or None,
            vendor=Vendor(id=item.vendor_id, name=item.vendor_name)
            if is_vendor_item and item.vendor_id is not None
            else None,
            brand_name=item.brand_name or None,
            fabric=item.fabric or None,
            gender=item.gender,
            images=images_of(item),
            variants=variants_of(item),
            min_price_paise=item.min_price_paise,
            returnable=item.returnable,
            return_window_days=item.return_window_days,
            buyable=is_buyable(item),
            external_url=item.external_url or None,
            share_url=settings.PUBLIC_WEB_BASE_URL + product_share_path(item.title, item.pk),
            chart_vendor_id=item.vendor_id if is_vendor_item else None,
            chart_group=(item.attributes or {}).get("size_group") if is_vendor_item else None,
        )


@strawberry.type
class CatalogQuery:
    @strawberry.field(permission_classes=[IsAuthenticated])
    async def product(self, info: Info, id: uuid.UUID) -> Product | None:  # noqa: A002
        """One product, or null when it does not exist or is not approved. Guests may look."""
        item = await sync_to_async(product_get)(id)
        return Product.from_item(item) if item is not None else None
