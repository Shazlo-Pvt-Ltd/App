"""Load a small demo catalog so the feed, closets and cart can be tried by hand (Postman).

Nothing else can create products on a running server yet: the vendor-event endpoint arrives in
Phase 6 and the legacy import was skipped. Everything here is marked `attributes.demo = true`,
so `--reset` removes exactly the demo products and nothing else. Ids are derived from fixed
names, so running it twice updates the same rows and the Postman collection can refer to them.

The embeddings are made up, not from CLIP: each category gets a random direction and every
product sits close to its category's direction. That is enough to watch the feed learn a
taste (like a kurta and kurtas come first); it says nothing about real image similarity.

Every product also gets a few approved reviews by made-up shoppers, so a card has a rating and
its details have a Reviews section. The reviewers cannot sign in. No photos: they need R2.

The three demo vendors have published brand profiles with size charts, so they are in Stores and
their cards have a Size guide. Sarees are one size and get none.
"""

import math
import random
import uuid
from dataclasses import dataclass
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction
from django.db.models import Q
from django.utils.text import slugify

from shazlo.catalog.models import (
    EMBEDDING_DIMENSIONS,
    BrandProfile,
    CatalogItem,
    ProductEmbedding,
)
from shazlo.catalog.services import variant_stock_record
from shazlo.orders.models import Inventory
from shazlo.reviews.models import Review
from shazlo.reviews.services import review_decide, review_submit
from shazlo.users.models import User, UserProfile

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
CITIES = ["Jaipur", "Ahmedabad", "Surat"]  # one per vendor
SIZES = ["S", "M", "L", "XL"]
COLORS = ["Red", "Blue", "Green", "Black", "Mustard"]
REVIEWERS = ["Aarohi", "Diya", "Kabir", "Meera", "Rohan", "Sana", "Vikram", "Isha"]
# Which size chart a category's products use.
SIZE_GROUPS = {
    "kurtas": "tops",
    "shirts": "tops",
    "dresses": "dresses",
    "lehengas": "dresses",
    "jackets": "jackets",
}
# Centimetres for S, M, L and XL, as the vendor portal would send them.
SIZE_CHARTS: dict[str, dict[str, list[int]]] = {
    "tops": {
        "chest": [92, 98, 104, 110],
        "shoulder": [39, 41, 43, 45],
        "sleeve": [58, 60, 61, 62],
        "length": [68, 70, 72, 74],
    },
    "dresses": {
        "bust": [86, 92, 98, 104],
        "waist": [70, 76, 82, 88],
        "hip": [94, 100, 106, 112],
        "length": [100, 102, 104, 106],
    },
    "jackets": {
        "chest": [100, 106, 112, 118],
        "shoulder": [42, 44, 46, 48],
        "sleeve": [60, 62, 63, 64],
        "length": [64, 66, 68, 70],
    },
}
# (stars, words)
REVIEW_TEXTS = [
    (5, "Fits true to size and the fabric feels soft."),
    (5, "Looks just like the photos. Got compliments on the first day."),
    (4, "Good stitching. The colour is a shade darker than shown."),
    (4, "Comfortable for all day wear. Washes well."),
    (5, "Worth the price. I would order another colour."),
    (3, "Nice piece, but it runs a little loose."),
    (4, "Delivery was quick and the finish is neat."),
    (3, "Fabric is fine. The length was shorter than I expected."),
]

# Three products every demo has, found by name in the Postman collection.
FIXED = {
    "single": "one size, buyable: closetAddToCart works",
    "sized": "sizes S, M and L: closetAddToCart reports needsVariant",
    "scraped": "link-out only: cannot be bought here, and kept out of the feed",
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


def reviewer_id(name: str) -> uuid.UUID:
    return demo_id(f"reviewer:{name}")


def _reviewers() -> list[User]:
    users = []
    for name in REVIEWERS:
        user, created = User.objects.get_or_create(
            pk=reviewer_id(name),
            defaults={"username": f"demo-reviewer-{name.lower()}", "first_name": name},
        )
        if created:
            user.set_unusable_password()
            user.save(update_fields=["password"])
            UserProfile.objects.create(user=user)
        users.append(user)
    return users


def _seed_reviews(spec_key: str, reviewers: list[User]) -> None:
    """3 to 8 approved reviews, the same ones every run. Core shows a rating from 3 up."""
    rng = random.Random(f"reviews:{spec_key}")  # noqa: S311 - repeatable demo data
    authors = rng.sample(reviewers, rng.randrange(3, len(reviewers) + 1))
    for number, author in enumerate(authors):
        stars, words = rng.choice(REVIEW_TEXTS)
        review = review_submit(
            author,
            order_item_id=demo_id(f"order-item:{spec_key}:{number}"),
            product_id=demo_id(spec_key),
            rating=stars,
            body=words,
        )
        if review.status == Review.Status.PENDING:
            review_decide(review.pk, approve=True, by=reviewers[0])


def vendor_id_of(name: str) -> uuid.UUID:
    return demo_id(f"vendor:{name}")


def _seed_brand_profiles() -> None:
    charts = {
        group: {
            "measurements": {
                size: {name: values[index] for name, values in columns.items()}
                for index, size in enumerate(SIZES)
            },
            "photo_url": "",
        }
        for group, columns in SIZE_CHARTS.items()
    }
    for name, city in zip(VENDORS, CITIES, strict=True):
        BrandProfile.objects.update_or_create(
            vendor_id=vendor_id_of(name),
            defaults={
                "published": True,
                "slug": slugify(name),
                "brand_name": name,
                "city": city,
                "sells": "both",
                "size_charts": charts,
            },
        )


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
        sizes = sorted(rng.sample(SIZES, rng.choice([1, 2, 3])), key=SIZES.index)
        specs.append(Spec(f"demo-{index}", category, False, sizes))
    return specs


class Command(BaseCommand):
    help = (
        "Load a demo catalog (shop products with made-up embeddings and reviews, and one link-out) "
        "for manual testing. Safe to repeat. --reset first removes the demo products."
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
                # A review holds only the product's id, so deleting the product leaves it behind.
                # A tester's own review goes too: the product comes back with a new rating.
                demo = CatalogItem.objects.filter(attributes__demo=True)
                by_demo_people = Q(author_id__in=[reviewer_id(n) for n in REVIEWERS])
                about_demo = Q(product_id__in=list(demo.values_list("pk", flat=True)))
                Review.objects.filter(by_demo_people | about_demo).delete()
                BrandProfile.objects.filter(pk__in=[vendor_id_of(n) for n in VENDORS]).delete()
                removed, _ = demo.delete()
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
        vendor_ids = [vendor_id_of(name) for name in VENDORS]
        _seed_brand_profiles()
        reviewers = _reviewers()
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
                "attributes": {"demo": True}
                | ({"size_group": SIZE_GROUPS[slug]} if slug in SIZE_GROUPS else {}),
                "min_price_paise": min(prices.values()),
                "max_price_paise": max(prices.values()),
                "images": images,
                "variants": variants,
                "returnable": not spec.scraped,
                "return_window_days": 0 if spec.scraped else 7,
                "external_url": "https://example.com/demo-shop" if spec.scraped else "",
                "status": CatalogItem.Status.APPROVED,
                # The app shows only what it can put in a bag; "scraped" is for the API tests.
                "feed_eligible": not spec.scraped,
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
            _seed_reviews(spec.key, reviewers)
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
