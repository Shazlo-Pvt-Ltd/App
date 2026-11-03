import uuid
from typing import Any

import factory
from factory.django import DjangoModelFactory

from shazlo.catalog.models import EMBEDDING_DIMENSIONS, CatalogItem, ProductEmbedding


def variant(price_paise: int = 79900, **extra: Any) -> dict[str, Any]:
    """One entry for CatalogItem.variants, with a fresh id."""
    return {
        "id": str(uuid.uuid4()),
        "size": "M",
        "color": "Red",
        "price_paise": price_paise,
        "mrp_paise": price_paise,
        **extra,
    }


def unit_vector(position: int) -> list[float]:
    """A 512-number vector that is 1.0 at one position and 0.0 elsewhere. Two such vectors at
    different positions are exactly perpendicular, which makes distances easy to predict."""
    vector = [0.0] * EMBEDDING_DIMENSIONS
    vector[position] = 1.0
    return vector


class CatalogItemFactory(DjangoModelFactory[CatalogItem]):
    class Meta:
        model = CatalogItem

    source = CatalogItem.Source.SCRAPED
    title = factory.Sequence(lambda n: f"Cotton kurta {n}")
    category_slug = "kurtas"
    category_name = "Kurtas"
    gender = CatalogItem.Gender.WOMEN
    min_price_paise = 79900
    max_price_paise = 79900
    external_url = factory.Sequence(lambda n: f"https://shop.example.test/p/{n}")


class VendorCatalogItemFactory(CatalogItemFactory):
    source = CatalogItem.Source.VENDOR
    vendor_id = factory.Faker("uuid4", cast_to=None)
    vendor_name = "Asha Textiles"
    commission_bps = 1500


class ProductEmbeddingFactory(DjangoModelFactory[ProductEmbedding]):
    class Meta:
        model = ProductEmbedding

    product = factory.SubFactory(CatalogItemFactory)
    model_version = "clip-v1"
    embedding = factory.LazyFunction(lambda: unit_vector(0))
    source_image_url = "https://images.example.test/1.jpg"
