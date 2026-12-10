"""Public REST for the product landing page: no login, approved items only."""

import uuid

from django.http import HttpRequest
from ninja import Router, Schema
from ninja.errors import HttpError

from shazlo.catalog.graphql import images_of
from shazlo.catalog.selectors import product_get
from shazlo.core.rate_limit import Rule, client_ip, hit

router = Router(tags=["catalog"])
public_router = Router(tags=["public"])

# No sign-in, so limited per address. Generous, because many phones share one address on a
# mobile network.
PRODUCT_PREVIEW_PER_IP = Rule("product_preview_ip", limit=60, window_seconds=60)


class ProductPreview(Schema):
    title: str
    vendor_name: str
    price_paise: int
    image_url: str | None


@public_router.get("/products/{product_id}", response=ProductPreview, auth=None)
def product_preview(request: HttpRequest, product_id: uuid.UUID) -> ProductPreview:
    """What a shared product link shows before the app is installed. A hidden item looks
    exactly like one that does not exist."""
    hit(PRODUCT_PREVIEW_PER_IP, client_ip(request))
    item = product_get(product_id)
    if item is None:
        raise HttpError(404, "not_found")
    images = images_of(item)
    return ProductPreview(
        title=item.title,
        vendor_name=item.vendor_name or item.brand_name,
        price_paise=item.min_price_paise,
        image_url=images[0].url if images else None,
    )
