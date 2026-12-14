"""The catalog: Core's own read copy of products, and their image embeddings.

Products are authored in the vendor-admin service and published to Core, where they land in
`CatalogItem`. Scraped items (the old Shazlo catalog) live in the same table and are link-out
only. An item reaches the feed only once it has an embedding (`feed_eligible`).
See docs/04-database-design.md tables 8 and 9 and docs/04b-database-notes.md section 3.
"""

from typing import Any

from django.contrib.postgres.fields import ArrayField
from django.contrib.postgres.indexes import GinIndex
from django.db import models
from django.db.models import F, Q
from pgvector.django import HnswIndex, VectorField

from shazlo.catalog.derive import color_families, max_discount_bps
from shazlo.core.models import BaseModel

EMBEDDING_DIMENSIONS = 512  # CLIP image embeddings


class CatalogItem(BaseModel):
    class Source(models.TextChoices):
        VENDOR = "vendor"
        SCRAPED = "scraped"

    class Gender(models.TextChoices):
        WOMEN = "women"
        MEN = "men"
        UNISEX = "unisex"

    class Status(models.TextChoices):
        APPROVED = "approved"
        HIDDEN = "hidden"  # unpublished by the vendor portal
        # Published, but its brand's profile (the name on the card and on orders) has not
        # arrived, or was unpublished. Never shown; the profile's arrival makes it approved.
        AWAITING_PROFILE = "awaiting_profile"

    source = models.CharField(max_length=10, choices=Source)
    # The vendor-admin service's id for the vendor. Plain id, not a foreign key: it is a
    # different database. Empty for scraped items.
    vendor_id = models.UUIDField(null=True, blank=True)
    vendor_name = models.CharField(max_length=120, blank=True)  # from the brand profile
    # Commission in basis points (100 = 1%), copied from the vendor's current rate. Null until the
    # vendor's rate is known: such an item can be seen but not bought (no rate is ever made up).
    commission_bps = models.PositiveSmallIntegerField(null=True, blank=True)
    brand_name = models.CharField(max_length=120, blank=True)
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    category_slug = models.CharField(max_length=80)
    category_name = models.CharField(max_length=120)
    gender = models.CharField(max_length=10, choices=Gender)
    fabric = models.CharField(max_length=80, blank=True)
    attributes = models.JSONField(default=dict, blank=True)
    # Prices are whole paise (integers), never floats.
    min_price_paise = models.PositiveIntegerField()
    max_price_paise = models.PositiveIntegerField()
    # JSON lists. Their shape is checked where items are written (the publish handler and the
    # importer), not by the database: images [{url, position}], variants [{id, size, color,
    # price_paise, mrp_paise}].
    images = models.JSONField(default=list, blank=True)
    variants = models.JSONField(default=list, blank=True)
    returnable = models.BooleanField(default=False)
    return_window_days = models.PositiveSmallIntegerField(default=0)
    external_url = models.URLField(max_length=500, blank=True)  # where scraped items link out
    status = models.CharField(max_length=16, choices=Status, default=Status.APPROVED)
    # True only for an approved item that has an embedding. Set by the embedding job.
    feed_eligible = models.BooleanField(default=False)
    # When the embedding job last gave up on this item (a photo that is not an image, or a
    # service that stayed down through every retry). The sweep leaves it alone for a day, so one
    # bad photo cannot make us call the service every five minutes for ever.
    embedding_failed_at = models.DateTimeField(null=True, blank=True)
    # When an embedding job for this item was last queued by the sweep or started its first
    # try. The job retries for about two hours while the service is down; the sweep leaves the
    # item alone meanwhile, instead of starting another job every five minutes.
    embedding_queued_at = models.DateTimeField(null=True, blank=True)
    # The vendor-admin version that produced this copy; older publishes are ignored.
    version = models.PositiveIntegerField(default=1)
    source_updated_at = models.DateTimeField(null=True, blank=True)
    # Worked out from `variants` on every save (catalog/derive.py), so the feed's filters read a
    # column and an index instead of every product's JSON. Never set them by hand.
    max_discount_bps = models.PositiveSmallIntegerField(default=0)  # biggest saving, of the MRP
    color_families = ArrayField(models.CharField(max_length=12), default=list, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(min_price_paise__lte=F("max_price_paise")),
                name="catalog_item_min_price_not_above_max",
            ),
            models.CheckConstraint(
                condition=Q(commission_bps__isnull=True) | Q(commission_bps__lte=10000),
                name="catalog_item_commission_at_most_100_percent",
            ),
            models.CheckConstraint(
                condition=Q(source="scraped") | Q(vendor_id__isnull=False),
                name="catalog_item_vendor_items_have_a_vendor",
            ),
            models.CheckConstraint(
                condition=Q(feed_eligible=False) | Q(status="approved"),
                name="catalog_item_only_approved_items_reach_the_feed",
            ),
        ]
        indexes = [
            # The feed filters on these two, and only ever sees eligible items.
            models.Index(
                fields=["category_slug", "gender"],
                condition=Q(feed_eligible=True),
                name="catalog_item_feed_idx",
            ),
            models.Index(fields=["vendor_id"], name="catalog_item_vendor_idx"),
            models.Index(fields=["status"], name="catalog_item_status_idx"),
            # The embedding sweep runs every five minutes and asks for the oldest approved items
            # that are not in the feed. Almost none are, so this index stays tiny.
            models.Index(
                fields=["updated_at", "id"],
                condition=Q(status="approved", feed_eligible=False),
                name="catalog_item_needs_embed_idx",
            ),
            # The same sweep also retries, after a day, products whose last job failed. Only
            # those have a value here, so this index stays tiny too.
            models.Index(
                fields=["embedding_failed_at"],
                condition=Q(embedding_failed_at__isnull=False),
                name="catalog_item_embed_failed_idx",
            ),
            # cartAdd knows only a variant id, which lives inside this JSON list. This index
            # lets "the product holding variant X" use `variants @> [{"id": X}]` without a scan.
            GinIndex(
                fields=["variants"], opclasses=["jsonb_path_ops"], name="catalog_item_variants_gin"
            ),
            # The colour filter: "any of these families" is an array overlap.
            GinIndex(fields=["color_families"], name="catalog_item_colors_gin"),
        ]

    def __str__(self) -> str:
        return self.title

    def save(self, *args: Any, **kwargs: Any) -> None:
        variants = [v for v in self.variants if isinstance(v, dict)] if self.variants else []
        self.max_discount_bps = max_discount_bps(variants)
        self.color_families = color_families(str(v["color"]) for v in variants if v.get("color"))
        update_fields = kwargs.get("update_fields")
        if update_fields is not None and "variants" in update_fields:
            kwargs["update_fields"] = {*update_fields, "max_discount_bps", "color_families"}
        super().save(*args, **kwargs)


class ProductEmbedding(models.Model):
    """The 512 numbers describing a product's photo, used to find similar products.

    One row per product (the product id is the primary key). Core asks the embedding service
    for it after a product is published; the vendor-admin service never sees vectors.
    """

    product = models.OneToOneField(
        CatalogItem, primary_key=True, on_delete=models.CASCADE, related_name="embedding"
    )
    model_version = models.CharField(max_length=40)  # which model made it; one at a time
    embedding = VectorField(dimensions=EMBEDDING_DIMENSIONS)
    source_image_url = models.URLField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            # Nearest-neighbour search by cosine distance (the `<=>` operator).
            HnswIndex(
                name="product_embedding_hnsw",
                fields=["embedding"],
                m=16,
                ef_construction=64,
                opclasses=["vector_cosine_ops"],
            ),
            # The sweep looks for vectors made by any model but the current one.
            models.Index(fields=["model_version"], name="product_embedding_model_idx"),
        ]

    def __str__(self) -> str:
        return f"embedding of {self.product_id} ({self.model_version})"


class InboxEvent(models.Model):
    """An event received from the vendor-admin service, kept so a re-sent one is recognised.

    The sender retries until it gets an answer, so the same event can arrive more than once.
    The event id is the primary key: a second insert of the same id fails, and that failure
    is how a duplicate is detected, even when two copies arrive at the same moment.
    """

    class Outcome(models.TextChoices):
        ACCEPTED = "accepted"
        STALE = "stale"  # older than what we already hold, so it changed nothing

    event_id = models.UUIDField(primary_key=True)
    type = models.CharField(max_length=60)
    producer = models.CharField(max_length=40, blank=True)
    # The aggregate's version the event carried. With type and payload it tells a true repeat
    # (a duplicate) from a different event reusing the id (refused, 409).
    version = models.PositiveIntegerField(null=True, blank=True)
    payload = models.JSONField()
    outcome = models.CharField(max_length=10, choices=Outcome)
    received_at = models.DateTimeField(auto_now_add=True, db_index=True)

    def __str__(self) -> str:
        return f"{self.type} {self.event_id}"


class ProductTombstone(models.Model):
    """The fact that a product was unpublished before Core ever saw it published.

    Events about one product can arrive in any order. An unpublish for a product Core holds
    hides it and bumps its version, which is how an older publish is recognised as stale. An
    unpublish for a product Core has *not* seen has no row to hide, so without this table the
    fact would be lost and the older publish that follows would put the product on sale.

    Only such products have a row here. It is not a `CatalogItem`, so it can never appear in the
    feed, in a search, in a count or in an admin list, and nothing has to be invented to fill the
    item's required fields. The row goes away when a newer publish creates the real product.
    """

    product_id = models.UUIDField(primary_key=True)
    version = (
        models.PositiveIntegerField()
    )  # the unpublish's version: nothing at or below it counts
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self) -> str:
        return f"product {self.product_id} unpublished at version {self.version}"


class VendorState(models.Model):
    """What Core knows about a vendor, from the vendor-admin service's events.

    Only vendors the service has said something about have a row. A vendor with no row counts
    as approved: it could not have published a product otherwise. Status and commission each keep
    their own version, because the two kinds of event may share one counter on the sender's side
    and arrive out of order: a commission change made before a status change but delivered after
    it is still the newest word on the commission.
    """

    class Status(models.TextChoices):
        APPLIED = "applied"
        UNDER_REVIEW = "under_review"
        APPROVED = "approved"
        REJECTED = "rejected"
        SUSPENDED = "suspended"

    # The vendor-admin service's id for the vendor: a plain id, not a foreign key.
    vendor_id = models.UUIDField(primary_key=True)
    status = models.CharField(max_length=12, choices=Status, default=Status.APPROVED)
    status_version = models.PositiveIntegerField(default=0)  # 0: no status event seen yet
    # Basis points (100 = 1%). Null until a commission event arrives; products carry their own
    # copy until then.
    commission_bps = models.PositiveSmallIntegerField(null=True, blank=True)
    commission_effective_from = models.DateTimeField(null=True, blank=True)
    commission_version = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(commission_bps__isnull=True) | Q(commission_bps__lte=10000),
                name="vendor_state_commission_at_most_100_percent",
            ),
        ]
        indexes = [
            # The shop asks "which vendors are NOT approved" on every read: a short list.
            models.Index(
                fields=["vendor_id"],
                condition=~Q(status="approved"),
                name="vendor_state_blocked_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"vendor {self.vendor_id}: {self.status}"


class BrandProfile(models.Model):
    """A vendor's brand page, from the vendor portal's `brand_profile.*` events.

    One row per vendor (the vendor id is the aggregate id). Its products are shown only while it is
    published: the brand name on every card and order comes from here. An unpublish that arrives
    before any publish still makes a row (unpublished, at that version), so an older publish
    arriving later is recognised as stale.
    """

    vendor_id = models.UUIDField(primary_key=True)
    published = models.BooleanField(default=False)
    slug = models.CharField(max_length=80, blank=True)
    brand_name = models.CharField(max_length=120, blank=True)
    tagline = models.CharField(max_length=160, blank=True)
    about = models.TextField(blank=True)
    logo_url = models.URLField(max_length=500, blank=True)
    banner_url = models.URLField(max_length=500, blank=True)
    website_url = models.URLField(max_length=500, blank=True)
    instagram_handle = models.CharField(max_length=60, blank=True)
    categories = models.JSONField(default=list, blank=True)
    price_min_paise = models.PositiveIntegerField(null=True, blank=True)
    price_max_paise = models.PositiveIntegerField(null=True, blank=True)
    # Proposed by Core as additions to the contract (contracts/README.md): optional until the
    # vendor portal sends them.
    city = models.CharField(max_length=80, blank=True)
    sells = models.CharField(max_length=5, blank=True)  # "women", "men" or "both"
    # Proposed too: the brand's size charts, {size_group: {"measurements": {size: {name: cm}},
    # "photo_url": ...}}, from the portal's `size_charts` (one per vendor and size group).
    size_charts = models.JSONField(default=dict, blank=True)
    version = models.PositiveIntegerField(default=0)
    published_at = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(published=False) | (~Q(brand_name="") & ~Q(slug="")),
                name="brand_profile_published_has_a_name_and_slug",
            ),
            models.CheckConstraint(
                condition=Q(price_min_paise__isnull=True)
                | Q(price_max_paise__isnull=True)
                | Q(price_min_paise__lte=F("price_max_paise")),
                name="brand_profile_price_range_in_order",
            ),
        ]

    def __str__(self) -> str:
        shown = "published" if self.published else "not shown"
        return f"{self.brand_name or self.vendor_id} ({shown})"


class VariantStock(models.Model):
    """Whether a vendor variant can be bought now: the catalog's read-only copy of stock.

    Stock itself lives in `orders.Inventory`, which the catalog may not import (orders sits above
    it). The stock writes in `orders/inventory.py` keep this row in step, in the same transaction,
    whenever a variant's available count crosses zero. Rows are written one variant at a time in
    the same ascending order the stock rows are locked in, so this copy adds no new lock order.

    `listed` is the catalog's own half: whether the product still offers the variant. A product
    republished without a variant keeps its stock (the stock row stays), so the feed asks for a
    variant that is both in stock and listed. A variant with no row has never been counted, which
    counts as out of stock, the same as `orders.inventory.stock_lock` treats it.
    """

    variant_id = models.UUIDField(primary_key=True)
    product = models.ForeignKey(CatalogItem, on_delete=models.CASCADE, related_name="variant_stock")
    in_stock = models.BooleanField()
    listed = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            # The feed's question, "does this product have anything to sell": only rows that do.
            models.Index(
                fields=["product"],
                condition=Q(in_stock=True, listed=True),
                name="variant_stock_sellable_idx",
            ),
        ]

    def __str__(self) -> str:
        return f"variant {self.variant_id}: {'in stock' if self.in_stock else 'sold out'}"


class ProductRating(models.Model):
    """The sum and count of a product's approved reviews: the catalog's read-only copy (B23).

    Reviews live in `shazlo.reviews`, which the catalog may not import. The reviews app keeps this
    row in step, in the same transaction, whenever a review enters or leaves `approved`, so a
    product read takes its rating from one row (catalog/ratings.py decides what is shown).
    """

    product = models.OneToOneField(
        CatalogItem, primary_key=True, on_delete=models.CASCADE, related_name="rating"
    )
    rating_sum = models.PositiveIntegerField(default=0)
    rating_count = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            # Every rating is 1 to 5 stars, so the sum lies between count and five times count.
            models.CheckConstraint(
                condition=Q(rating_sum__gte=F("rating_count"))
                & Q(rating_sum__lte=F("rating_count") * 5),
                name="product_rating_sum_fits_its_count",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.product_id}: {self.rating_sum} over {self.rating_count}"
