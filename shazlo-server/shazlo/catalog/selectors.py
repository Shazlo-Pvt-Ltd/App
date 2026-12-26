"""Catalog reads: product_get and product_list (with filters), which vendors are blocked, which
variants are in stock, and what Core holds of the vendor portal's aggregates.

Only approved items of approved vendors are ever shown, and the scraped ones (other shops') only
with SHOW_SCRAPED_PRODUCTS on. The feed goes one step further and
shows only items that also have an embedding (`feed_eligible`) and, for a vendor's item, a size
in stock; `product_list` enforces both. A product page still opens for a sold-out item, with
every size shown as sold out.
"""

import uuid
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal

from django.conf import settings
from django.contrib.postgres.aggregates import ArrayAgg
from django.db.models import (
    BooleanField,
    CharField,
    Count,
    Exists,
    ExpressionWrapper,
    F,
    Func,
    Max,
    Min,
    OuterRef,
    Q,
    QuerySet,
    Value,
)
from django.db.models.fields.json import KeyTextTransform, KeyTransform
from django.db.models.functions import Lower

from shazlo.catalog.derive import COLOR_FAMILIES
from shazlo.catalog.models import (
    BrandProfile,
    CatalogItem,
    ProductRating,
    ProductTombstone,
    VariantStock,
    VendorState,
)
from shazlo.integrations.modal import current_model_version

# The publish event queues the embedding itself, so the sweep leaves a product alone for a while
# before deciding that event was lost.
EMBEDDING_GRACE = timedelta(minutes=10)
# After the job gives up on a product, how long the sweep waits before trying it again.
EMBEDDING_RETRY_AFTER = timedelta(hours=24)
# How long a queued job may still be working: waiting in the queue, then retrying with backoff
# for about two hours (embed_product's retry settings; a test keeps this longer than those).
# A queued message that is lost is found again after this, not after five minutes.
EMBEDDING_JOB_WINDOW = timedelta(hours=3)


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
    min_discount_bps: int | None = None  # at least this much off on some size
    colors: Sequence[str] = ()  # colour families (catalog/derive.py COLOR_FAMILIES)
    cities: Sequence[str] = ()  # the store's city, from its brand profile
    brands: Sequence[str] = ()  # big labels (scraped items) by brand name, ignoring case


def _blocked_vendors() -> QuerySet[VendorState]:
    return VendorState.objects.exclude(status=VendorState.Status.APPROVED)


def vendor_ids_blocked(vendor_ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    """Which of these vendors may not sell: any status but approved. A vendor Core has never
    heard of is not blocked (it could not have published a product if it were not approved)."""
    return set(
        _blocked_vendors().filter(vendor_id__in=list(vendor_ids)).values_list("pk", flat=True)
    )


def _sellable() -> QuerySet[CatalogItem]:
    """Approved items, except those of a vendor that is not approved and, unless
    SHOW_SCRAPED_PRODUCTS is on, the scraped ones. Every read a customer makes goes through here.
    Items with no vendor are not excluded with the blocked vendors: Django adds the IS NOT NULL
    that SQL's NOT IN needs."""
    items = CatalogItem.objects.filter(status=CatalogItem.Status.APPROVED).exclude(
        vendor_id__in=_blocked_vendors().values("vendor_id")
    )
    if not settings.SHOW_SCRAPED_PRODUCTS:
        items = items.exclude(source=CatalogItem.Source.SCRAPED)
    return items


def is_buyable(item: CatalogItem) -> bool:
    """Whether the item can be bought in Shazlo. A scraped item links out to its shop instead; a
    vendor's item waits until the vendor's commission is known, since no order is ever priced at a
    made-up rate."""
    return (
        item.source == CatalogItem.Source.VENDOR
        and item.vendor_id is not None
        and item.commission_bps is not None
    )


def size_charts_of(vendor_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, dict[str, Any]]:
    """The size charts of these vendors' published brand profiles, by vendor (one query)."""
    wanted = list(vendor_ids)
    if not wanted:
        return {}
    rows = BrandProfile.objects.filter(pk__in=wanted, published=True).values_list(
        "vendor_id", "size_charts"
    )
    return {vendor_id: charts or {} for vendor_id, charts in rows}


def products_visible() -> QuerySet[CatalogItem]:
    """Every product a shopper may see: approved, of a vendor that may sell. Sold-out products
    are included (a product page or a list shows them with their sizes sold out)."""
    return _sellable()


def product_get(product_id: uuid.UUID) -> CatalogItem | None:
    """One approved item of an approved vendor, or None. A hidden item, or one whose vendor is
    blocked, looks exactly like one that does not exist."""
    return _sellable().filter(pk=product_id).first()


def product_ratings(product_ids: Iterable[uuid.UUID]) -> dict[uuid.UUID, tuple[int, int]]:
    """The (sum, count) of each product's approved reviews; a product with none is left out.
    One query on the primary key."""
    wanted = list(product_ids)
    if not wanted:
        return {}
    rows = ProductRating.objects.filter(pk__in=wanted).values_list(
        "pk", "rating_sum", "rating_count"
    )
    return {product_id: (total, count) for product_id, total, count in rows}


def variants_in_stock(variant_ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
    """Which of these variants can be bought now. One query on the primary key."""
    wanted = list(variant_ids)
    if not wanted:
        return set()
    return set(
        VariantStock.objects.filter(pk__in=wanted, in_stock=True).values_list("pk", flat=True)
    )


def _has_something_to_sell() -> Q:
    """A vendor item needs at least one size it still offers in stock. A scraped item is never
    sold here (the shopper is sent to the brand), so stock does not apply to it."""
    sellable_variant = VariantStock.objects.filter(
        product=OuterRef("pk"), in_stock=True, listed=True
    )
    return Q(source=CatalogItem.Source.SCRAPED) | Q(Exists(sellable_variant))


def product_list(filters: ProductFilters | None = None) -> QuerySet[CatalogItem]:
    """Items that can appear in the feed (approved, of an approved vendor, with an embedding,
    and for a vendor's item, something in stock) and match the filters.

    - gender: an item for "unisex" matches a women's or a men's search too.
    - price: an item matches when any part of its price range falls inside the asked range
      (its lowest price is at most the ceiling, and its highest is at least the floor).
    - fabrics: compared ignoring case.
    - discount: some size is at least this much below its MRP.
    - colours: some size is in one of these colour families.
    - cities: the vendor's published brand profile names one of these cities, ignoring case. A
      scraped item has no store city, so a city filter leaves it out.
    Several values in one filter mean "any of these"; different filters all must match.
    Ordered newest first, which is only a stable default: the feed ranks by similarity.
    """
    filters = filters or ProductFilters()
    items = _sellable().filter(_has_something_to_sell(), feed_eligible=True)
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
    if filters.vendor_ids or filters.brands:
        # Local stores (by vendor) and big labels (scraped items, by brand name, ignoring case)
        # may be picked together on the Stores filter: either kind matches.
        stores = Q(vendor_id__in=filters.vendor_ids) if filters.vendor_ids else Q(pk__in=[])
        if filters.brands:
            wanted = [brand.strip().lower() for brand in filters.brands]
            stores |= Q(source=CatalogItem.Source.SCRAPED, brand_lower__in=wanted)
        items = items.alias(brand_lower=Lower("brand_name")).filter(stores)
    if filters.source:
        items = items.filter(source=filters.source)
    if filters.min_discount_bps:
        items = items.filter(max_discount_bps__gte=filters.min_discount_bps)
    if filters.colors:
        items = items.filter(color_families__overlap=list(filters.colors))
    if filters.cities:
        wanted = [city.strip().lower() for city in filters.cities]
        in_city = BrandProfile.objects.alias(city_lower=Lower("city")).filter(
            published=True, city_lower__in=wanted
        )
        items = items.filter(vendor_id__in=in_city.values("vendor_id"))
    return items.order_by("-created_at", "id")


# --- the filter screen's options ---------------------------------------------------------------

MAX_MATERIALS = 50


@dataclass(frozen=True)
class CategoryOption:
    slug: str
    name: str
    count: int


@dataclass(frozen=True)
class NamedCount:
    name: str
    count: int


@dataclass(frozen=True)
class StoreOption:
    vendor_id: uuid.UUID
    name: str
    city: str


@dataclass(frozen=True)
class FilterOptions:
    min_price_paise: int | None  # None when nothing matches
    max_price_paise: int | None
    categories: list[CategoryOption]
    colors: list[str]  # colour families, in the design's order
    materials: list[NamedCount]
    stores: list[StoreOption]
    cities: list[str]


def filter_options(gender: str | None) -> FilterOptions:
    """What the filter screen can offer for this collection: only values some product in the
    feed (for this gender, unisex included) actually has, so no filter leads to an empty feed.

    A handful of grouped queries over the feed's own set. Not cached: the screen is opened now
    and then, and the set is the feed's indexed one; cache it if a benchmark says so.
    """
    items = product_list(ProductFilters(gender=gender))
    prices = items.aggregate(low=Min("min_price_paise"), high=Max("max_price_paise"))
    categories = [
        CategoryOption(slug=row["category_slug"], name=row["name"], count=row["count"])
        for row in items.values("category_slug")
        .annotate(name=Max("category_name"), count=Count("id"))
        .order_by("-count", "category_slug")
    ]
    each_family = Func(F("color_families"), function="unnest", output_field=CharField())
    present = set(items.annotate(family=each_family).values_list("family", flat=True))
    materials = [
        NamedCount(name=row["name"], count=row["count"])
        for row in items.exclude(fabric="")
        .annotate(key=Lower("fabric"))
        .values("key")
        .annotate(name=Max("fabric"), count=Count("id"))
        .order_by("-count", "key")[:MAX_MATERIALS]
    ]
    profiles = BrandProfile.objects.filter(
        published=True, vendor_id__in=items.values("vendor_id")
    ).order_by("brand_name", "vendor_id")
    stores = [StoreOption(p.vendor_id, p.brand_name, p.city) for p in profiles]
    return FilterOptions(
        min_price_paise=prices["low"],
        max_price_paise=prices["high"],
        categories=categories,
        colors=[family for family in COLOR_FAMILIES if family in present],
        materials=materials,
        stores=stores,
        cities=sorted({store.city for store in stores if store.city}, key=str.casefold),
    )


# --- the Stores screen -------------------------------------------------------------------------

PREVIEW_IMAGES = 2  # the design shows two photos on each store card


@dataclass(frozen=True)
class Store:
    """A local store (a vendor with a published brand profile) or a big label (scraped items of
    one brand). `vendor_id` or `brand` is what the feed's Stores filter takes."""

    kind: Literal["local", "label"]
    vendor_id: uuid.UUID | None
    brand: str | None
    name: str
    city: str
    logo_url: str
    genders: list[str]  # "women" and/or "men" (a unisex product counts for both)
    preview_images: list[str]


def _genders(found: Iterable[str]) -> list[str]:
    present = set(found)
    if CatalogItem.Gender.UNISEX in present:
        present |= {CatalogItem.Gender.WOMEN, CatalogItem.Gender.MEN}
    return [g for g in (CatalogItem.Gender.WOMEN, CatalogItem.Gender.MEN) if g in present]


def stores_list(gender: str | None = None, search: str = "") -> list[Store]:
    """Every store with something to swipe in the collection, local stores and labels together,
    by name. Built from the feed's own set, so a store with nothing in the feed is not listed and
    its counts and photos are what the shopper will see. Two grouped queries and one for profiles.
    """
    items = product_list(ProductFilters(gender=gender))
    first_photo = KeyTextTransform("url", KeyTransform(0, "images"))
    by_vendor = {
        row["vendor_id"]: row
        for row in items.filter(source=CatalogItem.Source.VENDOR)
        .values("vendor_id")
        .annotate(
            genders=ArrayAgg("gender", distinct=True),
            photos=ArrayAgg(first_photo, order_by="-created_at"),
        )
        .order_by()
    }
    stores = [
        Store(
            kind="local",
            vendor_id=profile.vendor_id,
            brand=None,
            name=profile.brand_name,
            city=profile.city,
            logo_url=profile.logo_url,
            genders=_genders(by_vendor[profile.vendor_id]["genders"]),
            preview_images=[p for p in by_vendor[profile.vendor_id]["photos"] if p][
                :PREVIEW_IMAGES
            ],
        )
        for profile in BrandProfile.objects.filter(
            published=True, vendor_id__in=[v for v in by_vendor if v]
        )
    ]
    labels = (
        items.filter(source=CatalogItem.Source.SCRAPED)
        .exclude(brand_name="")
        .annotate(key=Lower("brand_name"))
        .values("key")
        .annotate(
            name=Max("brand_name"),
            genders=ArrayAgg("gender", distinct=True),
            photos=ArrayAgg(first_photo, order_by="-created_at"),
        )
        .order_by()
    )
    stores += [
        Store(
            kind="label",
            vendor_id=None,
            brand=row["name"],
            name=row["name"],
            city="",
            logo_url="",
            genders=_genders(row["genders"]),
            preview_images=[p for p in row["photos"] if p][:PREVIEW_IMAGES],
        )
        for row in labels
    ]
    wanted = search.strip().casefold()
    return sorted(
        (store for store in stores if wanted in store.name.casefold()),
        key=lambda store: (store.name.casefold(), store.kind),
    )


# --- what Core holds of the vendor portal's aggregates (its nightly reconciliation) ------------

AggregateType = Literal["brand_profile", "product", "vendor"]
AGGREGATE_TYPES: tuple[AggregateType, ...] = ("brand_profile", "product", "vendor")


@dataclass(frozen=True)
class HeldVersion:
    aggregate_id: uuid.UUID
    version: int
    state: Literal["published", "unpublished"]


@dataclass(frozen=True)
class HeldCursor:
    """Where a page stopped. Products are read in two parts (products Core holds, then unpublishes
    remembered for products it never held), so the cursor says which part and the last id."""

    part: int
    id: uuid.UUID


@dataclass(frozen=True)
class HeldPage:
    items: list[HeldVersion]
    next_cursor: HeldCursor | None


def _vendor_products() -> QuerySet[Any]:
    shown = ExpressionWrapper(~Q(status=CatalogItem.Status.HIDDEN), output_field=BooleanField())
    return CatalogItem.objects.filter(source=CatalogItem.Source.VENDOR).annotate(
        held_version=F("version"), held_published=shown
    )


def _remembered_unpublishes() -> QuerySet[Any]:
    return ProductTombstone.objects.annotate(
        held_version=F("version"), held_published=Value(False, output_field=BooleanField())
    )


def _brand_profiles() -> QuerySet[Any]:
    return BrandProfile.objects.filter(version__gt=0).annotate(
        held_version=F("version"), held_published=F("published")
    )


def _vendors() -> QuerySet[Any]:
    # A row at status version 0 was made as a default by another event: it holds nothing of the
    # vendor aggregate. Only the status version is reported; the commission's is Core's own
    # proposal and keeps a counter of its own.
    return VendorState.objects.filter(status_version__gt=0).annotate(
        held_version=F("status_version"), held_published=Value(True, output_field=BooleanField())
    )


# Each aggregate's rows, in parts read one after the other. Every part shares the shape
# (pk, held_version, held_published).
_HELD: dict[AggregateType, tuple[Callable[[], QuerySet[Any]], ...]] = {
    "brand_profile": (_brand_profiles,),
    "product": (_vendor_products, _remembered_unpublishes),
    "vendor": (_vendors,),
}


def held_versions(aggregate: AggregateType, *, after: HeldCursor | None, limit: int) -> HeldPage:
    """One page of what Core holds of one kind of aggregate, by id, for the vendor portal to
    compare with what it published and re-send anything Core is behind on.

    Only aggregates Core has heard about are listed. A product Core never held but whose unpublish
    it remembers (a tombstone) is listed as unpublished, so the portal does not re-send it. One row
    past the page is read, to know whether there is a next page.
    """
    parts = _HELD[aggregate]
    found: list[tuple[int, HeldVersion]] = []
    for index in range(after.part if after else 0, len(parts)):
        rows = parts[index]()
        if after is not None and index == after.part:
            rows = rows.filter(pk__gt=after.id)
        wanted = limit + 1 - len(found)
        for pk, version, published in rows.order_by("pk").values_list(
            "pk", "held_version", "held_published"
        )[:wanted]:
            state: Literal["published", "unpublished"] = "published" if published else "unpublished"
            found.append((index, HeldVersion(aggregate_id=pk, version=version, state=state)))
        if len(found) > limit:
            break
    if len(found) <= limit:
        return HeldPage([held for _, held in found], None)
    last_part, last = found[limit - 1]
    return HeldPage(
        [held for _, held in found[:limit]], HeldCursor(part=last_part, id=last.aggregate_id)
    )


def no_job_running(now: datetime) -> Q:
    """Products with no embedding job queued or retrying: never marked, or marked long enough
    ago that the job is surely over (EMBEDDING_JOB_WINDOW)."""
    return Q(embedding_queued_at__isnull=True) | Q(
        embedding_queued_at__lte=now - EMBEDDING_JOB_WINDOW
    )


def embedding_candidates(
    now: datetime, limit: int, *, include_queued: bool = False
) -> list[CatalogItem]:
    """Approved products whose embedding is missing or due a redo, oldest first.

    Due a redo means the vector came from the stand-in or an older model (only checked while the
    real service is on: with it off, every vector is a stand-in and there is nothing better to
    replace it with, and the demo data keeps its hand-made vectors), or the product is in the
    feed but its last job failed: its photo changed and the new one was never embedded, so it is
    still shown on the old photo's vector. Trying again is cheap when nothing changed (the job
    finds its vector current and only clears the failure).
    Left out: products touched in the last few minutes (their own event is still working),
    products the job gave up on within the last day, and (unless `include_queued`, for work done
    right here rather than queued) products with a job queued or retrying.
    Not looked for: a product in the feed with no vector row and no failure noted. No code makes
    one; finding it would need a read of the whole catalog. Removing vectors by hand must also
    set feed_eligible to false.

    Small queries rather than one with ORs, each served by its own index ("not in the feed", the
    model version, a noted failure), so a catalog where everything is embedded costs a few empty
    index scans instead of a read of every product. The top `limit` of the merged (and
    de-duplicated) lists is always among the top `limit` of each, so merging loses nothing.
    Only the columns the sweep reads are loaded.
    """
    waiting = (
        CatalogItem.objects.filter(
            status=CatalogItem.Status.APPROVED, updated_at__lte=now - EMBEDDING_GRACE
        )
        .filter(
            Q(embedding_failed_at__isnull=True)
            | Q(embedding_failed_at__lte=now - EMBEDDING_RETRY_AFTER)
        )
        .only("id", "images", "updated_at")
    )
    if not include_queued:
        waiting = waiting.filter(no_job_running(now))
    oldest = ("updated_at", "id")
    in_feed = waiting.filter(feed_eligible=True)
    found = list(waiting.filter(feed_eligible=False).order_by(*oldest)[:limit])
    found += in_feed.filter(embedding_failed_at__isnull=False).order_by(*oldest)[:limit]
    if settings.USE_MODAL:
        version = current_model_version()
        # "Any other model" as two ranges, which a btree index can serve; `<>` cannot use one.
        other_model = Q(embedding__model_version__lt=version) | Q(
            embedding__model_version__gt=version
        )
        found += in_feed.filter(other_model).order_by(*oldest)[:limit]
    unique = {item.pk: item for item in found}  # a failed redo is in two of the lists
    return sorted(unique.values(), key=lambda item: (item.updated_at, item.id))[:limit]
