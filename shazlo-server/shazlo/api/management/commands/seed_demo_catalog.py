"""Load a small demo catalog so the feed, closets and cart can be tried by hand (Postman).

Nothing else can create products on a running server yet: the vendor-event endpoint arrives in
Phase 6 and the legacy import was skipped. Everything here is marked `attributes.demo = true`,
so `--reset` removes exactly the demo products and nothing else. Ids are derived from fixed
names, so running it twice updates the same rows and the Postman collection can refer to them.

The embeddings are made up, not from CLIP: each category gets a random direction and every
product sits close to its category's direction. That is enough to watch the feed learn a
taste (like a kurta and kurtas come first); it says nothing about real image similarity.
"""

import math
import random
import uuid
from dataclasses import dataclass
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from shazlo.catalog.models import EMBEDDING_DIMENSIONS, CatalogItem, ProductEmbedding
from shazlo.catalog.services import variant_stock_record
from shazlo.orders.models import Inventory

NAMESPACE = uuid.UUID("6f3b2a10-5e7d-4c1a-9b8e-2d4f6a8c0e11")
MODEL_VERSION = "demo-v1"
NOISE = 0.35  # how far a product strays from its category's direction

# (slug, name, gender, fabrics)
Category = tuple[str, str, str, list[str]]
CATEGORIES: list[Category] = [
    ("kurtas", "Kurtas", "women", ["cotton", "linen", "silk"]),
    ("sarees", "Sarees", "women", ["silk", "georgette", "cotton"]),
    ("lehengas", "Lehengas", "women", ["silk", "georgette"]),
    ("dresses", "Dresses", "women", ["cotton", "linen"]),
    ("shirts", "Shirts", "men", ["cotton", "linen"]),
    ("jackets", "Jackets", "unisex", ["denim", "cotton"]),
]
SINGULAR = {"Dresses": "Dress"}  # the rest just lose the final "s"
VENDORS = ["Jaipur Looms", "Ahmedabad Threads", "Surat Silks"]
SIZES = ["S", "M", "L", "XL"]
COLORS = ["Red", "Blue", "Green", "Black", "Mustard"]

# Three products every demo has, found by name in the Postman collection.
FIXED = {
    "single": "one size, buyable: closetAddToCart works",
    "sized": "sizes S, M and L: closetAddToCart reports needsVariant",
    "scraped": "link-out only: cannot be bought here",
}


# Units on hand for the fixed products, so every stock case can be tried by hand:
# "single" has a few, "sized" has S nearly gone, M plenty and L sold out.
FIXED_STOCK = {("single", "M"): 5, ("sized", "S"): 2, ("sized", "M"): 5, ("sized", "L"): 0}


def demo_id(key: str) -> uuid.UUID:
    return uuid.uuid5(NAMESPACE, key)


def variant_id(product_key: str, size: str) -> uuid.UUID:
    return demo_id(f"{product_key}:{size}")


@dataclass(frozen=True)
class Spec:
    key: str
    category: Category
    scraped: bool
    sizes: list[str]


def _unit(values: list[float]) -> list[float]:
    length = math.sqrt(sum(v * v for v in values))
    return [v / length for v in values]


def _direction(rng: random.Random) -> list[float]:
    return _unit([rng.gauss(0, 1) for _ in range(EMBEDDING_DIMENSIONS)])


def _near(rng: random.Random, centre: list[float]) -> list[float]:
    noise = _direction(rng)
    return _unit([c + NOISE * n for c, n in zip(centre, noise, strict=True)])


def build_specs(count: int) -> list[Spec]:
    by_slug = {c[0]: c for c in CATEGORIES}
    specs = [
        Spec("single", by_slug["kurtas"], False, ["M"]),
        Spec("sized", by_slug["kurtas"], False, ["S", "M", "L"]),
        Spec("scraped", by_slug["sarees"], True, ["M"]),
    ]
    rng = random.Random(7)  # noqa: S311 - repeatable demo data
    for index in range(len(specs), count):
        category = CATEGORIES[index % len(CATEGORIES)]
        scraped = index % 12 == 11  # one in twelve is a link-out product
        sizes = sorted(rng.sample(SIZES, rng.choice([1, 2, 3])), key=SIZES.index)
        specs.append(Spec(f"demo-{index}", category, scraped, sizes))
    return specs


class Command(BaseCommand):
    help = (
        "Load a demo catalog (vendor and link-out products with made-up embeddings) for manual "
        "testing. Safe to repeat. --reset first removes the demo products."
    )

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--count", type=int, default=60, help="how many products (3 to 500)")
        parser.add_argument("--reset", action="store_true", help="remove the demo products first")
        parser.add_argument(
            "--allow-non-debug",
            action="store_true",
            help="run even when DEBUG is off (never do this in production)",
        )

    def handle(self, *args: object, **options: Any) -> None:
        if not settings.DEBUG and not options["allow_non_debug"]:
            raise CommandError("Refusing to seed demo data with DEBUG off.")
        count = options["count"]
        if not 3 <= count <= 500:
            raise CommandError("--count must be between 3 and 500")
        with transaction.atomic():
            if options["reset"]:
                removed, _ = CatalogItem.objects.filter(attributes__demo=True).delete()
                self.stdout.write(f"Removed {removed} rows of demo data.")
            self._seed(count)
        self.stdout.write(self.style.SUCCESS(f"{count} demo products ready."))
        self.stdout.write("Products the Postman collection uses (ids are the same every run):")
        for key, note in FIXED.items():
            self.stdout.write(f"  {key:8} {demo_id(key)}  {note}")

    def _seed(self, count: int) -> None:
        rng = random.Random(42)  # noqa: S311 - repeatable demo data
        centres = {c[0]: _direction(rng) for c in CATEGORIES}
        stock_rng = random.Random(99)  # noqa: S311 - its own generator: stock never shifts the rest
        vendor_ids = [demo_id(f"vendor:{name}") for name in VENDORS]
        for spec in build_specs(count):
            slug, name, gender, fabrics = spec.category
            prices = {size: rng.randrange(499, 5000, 50) * 100 for size in spec.sizes}
            variants = [
                {
                    "id": str(variant_id(spec.key, size)),
                    "size": size,
                    "color": rng.choice(COLORS),
                    "price_paise": price,
                    "mrp_paise": price + 20000,
                }
                for size, price in prices.items()
            ]
            images = [
                {
                    "url": f"https://picsum.photos/seed/{spec.key}-{angle}/600/800",
                    "angle": angle,
                    "position": position,
                }
                for position, angle in enumerate(["front", "back"])
            ]
            vendor = rng.randrange(len(VENDORS))
            fabric = rng.choice(fabrics)
            number = spec.key.removeprefix("demo-")
            fields: dict[str, Any] = {
                "source": CatalogItem.Source.SCRAPED if spec.scraped else CatalogItem.Source.VENDOR,
                "vendor_id": None if spec.scraped else vendor_ids[vendor],
                "vendor_name": "" if spec.scraped else VENDORS[vendor],
                "brand_name": "Demo Label" if spec.scraped else "",
                "commission_bps": 0 if spec.scraped else 1500,
                "title": f"{fabric.title()} {SINGULAR.get(name, name[:-1])} {number}",
                "description": "Demo product for manual testing.",
                "category_slug": slug,
                "category_name": name,
                "gender": gender,
                "fabric": fabric,
                "attributes": {"demo": True},
                "min_price_paise": min(prices.values()),
                "max_price_paise": max(prices.values()),
                "images": images,
                "variants": variants,
                "returnable": not spec.scraped,
                "return_window_days": 0 if spec.scraped else 7,
                "external_url": "https://example.com/demo-shop" if spec.scraped else "",
                "status": CatalogItem.Status.APPROVED,
                "feed_eligible": True,
            }
            item, _ = CatalogItem.objects.update_or_create(pk=demo_id(spec.key), defaults=fields)
            ProductEmbedding.objects.update_or_create(
                product=item,
                defaults={
                    "embedding": _near(rng, centres[slug]),
                    "model_version": MODEL_VERSION,
                    "source_image_url": str(images[0]["url"]),
                },
            )
            if item.vendor_id is not None:
                for size in spec.sizes:
                    on_hand = FIXED_STOCK.get((spec.key, size), stock_rng.randrange(5, 31))
                    # Only a first run sets the count: a repeat must not undo live orders.
                    _, counted = Inventory.objects.get_or_create(
                        variant_id=variant_id(spec.key, size),
                        defaults={"product": item, "vendor_id": item.vendor_id, "on_hand": on_hand},
                    )
                    if counted:
                        variant_stock_record(
                            item.pk, variant_id(spec.key, size), in_stock=on_hand > 0
                        )
