"""The `product` query and the types it returns (docs/05-api-design.md section 3).

Images and variants are stored as JSON lists that are checked when items are written. Reading
is forgiving anyway: one malformed entry is skipped, it does not break the whole product.
"""

import logging
import uuid
from typing import Any

import strawberry
from asgiref.sync import sync_to_async
from strawberry.dataloader import DataLoader
from strawberry.types import Info

from shazlo.auth.context import request_loader
from shazlo.auth.permissions import IsAuthenticated
from shazlo.catalog.models import CatalogItem
from shazlo.catalog.selectors import is_buyable, product_get, variants_in_stock

logger = logging.getLogger(__name__)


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
            logger.warning("skipping a malformed image", extra={"product_id": str(item.pk)})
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
            logger.warning("skipping a malformed variant", extra={"product_id": str(item.pk)})
        else:
            variants.append(variant)
    return variants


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
        )


@strawberry.type
class CatalogQuery:
    @strawberry.field(permission_classes=[IsAuthenticated])
    async def product(self, info: Info, id: uuid.UUID) -> Product | None:  # noqa: A002
        """One product, or null when it does not exist or is not approved. Guests may look."""
        item = await sync_to_async(product_get)(id)
        return Product.from_item(item) if item is not None else None
