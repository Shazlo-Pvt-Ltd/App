"""Events from the vendor-admin service: product.published, product.updated,
product.unpublished, vendor.status_changed and vendor.commission_changed.

`event_receive` is the one entry point. The signed HTTP endpoint (shazlo/api/internal/events.py)
calls it after checking the signature; nothing here knows about HTTP.
See docs/05-api-design.md section 8.

Three rules keep it safe when the sender retries and events arrive out of order:
- an event id already seen is a duplicate and changes nothing;
- an event whose `version` is not higher than the stored one (the product's, or for a vendor the
  version of that kind of news) is stale and changes nothing;
- a bad payload is refused whole, never half applied.

Two more keep a signed sender from doing more than it should, whatever it sends:
- a product event cannot take over what it does not own: another vendor's product, a scraped
  item, or a variant id that another product already holds is refused;
- nothing is stored that the database or the JSON codec cannot take (NUL characters, numbers past
  the column, absurd nesting, unbounded lists): it is refused with `invalid_event` and the list of
  what is wrong. The sender retries an event that gets a 5xx until it gives up, so letting such a
  value crash the handler would be a poison pill.
"""

import uuid
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from functools import reduce
from operator import or_
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

from django.db import DataError, IntegrityError, connection, transaction
from django.db.models import Exists, OuterRef, Q, QuerySet
from pydantic import (
    AfterValidator,
    BaseModel,
    Field,
    ValidationError,
    field_validator,
    model_validator,
)

from shazlo.catalog.derive import category_slug
from shazlo.catalog.models import (
    BrandProfile,
    CatalogItem,
    InboxEvent,
    ProductEmbedding,
    ProductTombstone,
    VendorState,
)
from shazlo.catalog.services import variant_stock_relist
from shazlo.core.exceptions import ApplicationError
from shazlo.core.storable import (
    INT4_MAX,
    Moment,
    Text,
    check_json_shape,
    problem_lines,
    storable_moment,
)

Status = Literal["accepted", "duplicate", "stale"]

# Which of these variant ids (for this product) already have a stock row under another product.
# Stock is in orders, which sits above the catalog, so whoever calls `event_receive` passes it in
# (see api/internal/events.py): the catalog never imports orders.
StockedElsewhere = Callable[[uuid.UUID, set[str]], set[str]]


@dataclass(frozen=True)
class Received:
    """What a handler needs from the envelope: the aggregate's version (monotonic per aggregate,
    so an event at or below the held version is stale) and when the decision happened."""

    version: int
    occurred_at: datetime | None


Handler = Callable[[dict[str, Any], Received, StockedElsewhere | None], bool]

# --- how much an event may carry ---------------------------------------------------------------
# Every limit here is also in contracts/events/*.schema.json, and a test keeps the two in step.

# payload (1) > attributes (2) > a value (3) > a list inside it (4): real payloads stay below five.
# Deeper only ever means a broken or hostile sender.
MAX_PAYLOAD_DEPTH = 8
MAX_IMAGES = 10  # the contract's limit
# The contract sets no upper bound. A garment in 10 sizes and 20 colours is 200 variants, more than
# any real product has, and every stored variant adds entries to the GIN index on `variants`.
MAX_VARIANTS = 200
MAX_IMAGE_POSITION = 1000
MAX_IMAGE_ALT = 200
MAX_DESCRIPTION = 4000
MAX_ABOUT = 4000
MAX_SKU = 64
# The contract sets no bound. category_name holds 120 characters (the slug made from it is cut to
# fit its own 80-character column), and brand categories and subcategories use the same bound.
MAX_CATEGORY = 120
MAX_BRAND_CATEGORIES = 20
MAX_RETURN_WINDOW_DAYS = 30
MAX_VARIANT_LABEL = 32  # the contract's limit (OrderItem.size and .color hold 40)


def _http_url(url: str) -> str:
    """A photo URL is handed on to the embedding service, so it must be a plain web address:
    http or https, with a host, and no credentials in it."""
    if any(ord(character) <= 0x20 or ord(character) == 0x7F for character in url):
        raise ValueError("must not contain spaces or control characters")
    try:
        parts = urlsplit(url)
        parts.port  # noqa: B018 - reading it raises ValueError for a port outside 0-65535
    except ValueError:
        raise ValueError("must be a valid URL") from None
    if parts.scheme not in ("http", "https"):
        raise ValueError("must be an http or https URL")
    if not parts.hostname:
        raise ValueError("must have a host")
    if "@" in parts.netloc:
        raise ValueError("must not carry a user name or a password")
    return url


def _https_url(url: str) -> str:
    """The contract publishes HTTPS addresses only (photos are on Cloudinary)."""
    _http_url(url)
    if urlsplit(url).scheme != "https":
        raise ValueError("must be an https URL")
    return url


HttpsUrl = Annotated[Text, AfterValidator(_https_url)]


class _Image(BaseModel):
    url: HttpsUrl = Field(min_length=1, max_length=500)
    position: int = Field(ge=1, le=MAX_IMAGE_POSITION)
    alt: Text = Field(default="", max_length=MAX_IMAGE_ALT)


class _Variant(BaseModel):
    variant_id: uuid.UUID
    sku: Text = Field(min_length=1, max_length=MAX_SKU)
    size: Text = Field(default="", max_length=MAX_VARIANT_LABEL)
    color: Text = Field(default="", max_length=MAX_VARIANT_LABEL)
    price_paise: int = Field(ge=1, le=INT4_MAX)
    mrp_paise: int = Field(ge=1, le=INT4_MAX)

    @model_validator(mode="after")
    def _mrp_not_below_price(self) -> "_Variant":
        if self.mrp_paise < self.price_paise:
            raise ValueError("mrp_paise is below price_paise")
        return self


# Size charts, as the vendor portal keeps them (its services/size_charts.py): one per size group,
# in centimetres above 0 and at most 300 with at most one decimal. Proposed by Core as an optional
# part of brand_profile.published (contracts/publishing/README.md section 3.3).
SizeGroup = Literal["tops", "bottoms", "dresses", "jackets"]
SIZE_GROUP_MEASUREMENTS: dict[str, tuple[str, ...]] = {
    "bottoms": ("waist", "hip", "inseam", "length"),
    "tops": ("chest", "shoulder", "sleeve", "length"),
    "dresses": ("bust", "waist", "hip", "length"),
    "jackets": ("chest", "shoulder", "sleeve", "length"),
}
LETTER_SIZES = ("XS", "S", "M", "L", "XL", "XXL", "3XL", "One size")
WAIST_SIZES = tuple(str(n) for n in range(26, 41))
MAX_MEASUREMENT_CM = 300


def sizes_for(group: str) -> tuple[str, ...]:
    return (*LETTER_SIZES, *WAIST_SIZES) if group == "bottoms" else LETTER_SIZES


class _SizeChart(BaseModel):
    size_group: SizeGroup
    # {"M": {"chest": 96, "length": null}}: every measurement of the group, null when blank.
    measurements: dict[str, dict[str, float | None]]
    photo_url: HttpsUrl | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _sizes_and_measurements_belong_to_the_group(self) -> "_SizeChart":
        names, sizes = SIZE_GROUP_MEASUREMENTS[self.size_group], sizes_for(self.size_group)
        for size, values in self.measurements.items():
            if size not in sizes:
                raise ValueError(f"{size!r} is not a size of {self.size_group}")
            unknown = set(values) - set(names)
            if unknown:
                raise ValueError(f"{sorted(unknown)[0]!r} is not measured for {self.size_group}")
            for value in values.values():
                if value is not None and (
                    not 0 < value <= MAX_MEASUREMENT_CM or round(value, 1) != value
                ):
                    raise ValueError(
                        f"a measurement is above 0 and at most {MAX_MEASUREMENT_CM} cm, one decimal"
                    )
        return self


class ProductPublished(BaseModel):
    """The payload of product.published: the product's full approved state."""

    product_id: uuid.UUID
    vendor_id: uuid.UUID
    sku: Text = Field(min_length=1, max_length=MAX_SKU)
    title: Text = Field(min_length=1, max_length=200)
    description: Text = Field(default="", max_length=MAX_DESCRIPTION)
    category: Text = Field(min_length=1, max_length=MAX_CATEGORY)
    subcategory: Text = Field(default="", max_length=MAX_CATEGORY)
    gender: Literal["women", "men", "unisex"]
    fabric: Text = Field(default="", max_length=80)
    variants: list[_Variant] = Field(min_length=1, max_length=MAX_VARIANTS)
    images: list[_Image] = Field(min_length=1, max_length=MAX_IMAGES)
    weight_grams: int | None = Field(default=None, ge=1, le=INT4_MAX)
    returnable: bool
    return_window_days: int | None = Field(default=None, ge=0, le=MAX_RETURN_WINDOW_DAYS)
    published_at: Moment
    # Proposed by Core: which of the brand's size charts this product uses.
    size_group: SizeGroup | None = None

    @model_validator(mode="after")
    def _a_return_window_when_returnable(self) -> "ProductPublished":
        if self.returnable and self.return_window_days is None:
            raise ValueError("return_window_days is required when returnable is true")
        return self

    @model_validator(mode="after")
    def _variants_are_distinct(self) -> "ProductPublished":
        counts = Counter(v.variant_id for v in self.variants)
        repeated = sorted(str(variant_id) for variant_id, n in counts.items() if n > 1)
        if repeated:
            raise ValueError(f"variants: a variant_id appears twice: {', '.join(repeated[:5])}")
        return self


class ProductUnpublished(BaseModel):
    product_id: uuid.UUID
    vendor_id: uuid.UUID
    reason: Literal[
        "withdrawn", "archived", "back_in_review", "vendor_suspended", "rejected_after_publish"
    ]
    unpublished_at: Moment


class VendorStatusChanged(BaseModel):
    vendor_id: uuid.UUID
    status: Literal["approved", "rejected", "suspended"]
    reason: Text = Field(default="", max_length=500)
    changed_at: Moment


class VendorCommissionChanged(BaseModel):
    """Proposed by Core as an addition to the contract (contracts/README.md)."""

    vendor_id: uuid.UUID
    commission_bps: int = Field(ge=0, le=10000)
    effective_from: Moment


class _PriceRange(BaseModel):
    min_paise: int = Field(ge=0, le=INT4_MAX)
    max_paise: int = Field(ge=0, le=INT4_MAX)

    @model_validator(mode="after")
    def _in_order(self) -> "_PriceRange":
        if self.min_paise > self.max_paise:
            raise ValueError("max_paise is below min_paise")
        return self


class BrandProfilePublished(BaseModel):
    """The payload of brand_profile.published: the brand page's full approved state. `city` and
    `sells` are Core's proposed additions to the contract, optional until the portal sends them."""

    vendor_id: uuid.UUID
    slug: Text = Field(min_length=1, max_length=80, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    brand_name: Text = Field(min_length=1, max_length=120)
    tagline: Text = Field(default="", max_length=160)
    about: Text = Field(default="", max_length=MAX_ABOUT)
    logo_url: HttpsUrl | None = Field(default=None, max_length=500)
    banner_url: HttpsUrl | None = Field(default=None, max_length=500)
    website_url: HttpsUrl | None = Field(default=None, max_length=500)
    instagram_handle: Text = Field(default="", max_length=60, pattern=r"^[A-Za-z0-9._]*$")
    categories: list[Annotated[Text, Field(min_length=1, max_length=MAX_CATEGORY)]] = Field(
        min_length=1, max_length=MAX_BRAND_CATEGORIES
    )
    price_range: _PriceRange
    published_at: Moment
    city: Text = Field(default="", max_length=80)
    sells: Literal["women", "men", "both"] | None = None
    size_charts: list[_SizeChart] = Field(default=[], max_length=len(SIZE_GROUP_MEASUREMENTS))

    @field_validator("size_charts")
    @classmethod
    def _one_chart_per_group(cls, charts: list[_SizeChart]) -> list[_SizeChart]:
        groups = [chart.size_group for chart in charts]
        if len(set(groups)) != len(groups):
            raise ValueError("a size group appears twice")
        return charts

    @field_validator("categories")
    @classmethod
    def _categories_are_distinct(cls, categories: list[str]) -> list[str]:
        if len(set(categories)) != len(categories):
            raise ValueError("a category appears twice")
        if any(not category.strip() for category in categories):
            raise ValueError("a category is blank")
        return categories


class BrandProfileUnpublished(BaseModel):
    vendor_id: uuid.UUID
    reason: Literal["withdrawn", "vendor_suspended", "rejected_after_publish"]
    unpublished_at: Moment


def event_receive(
    envelope: dict[str, Any], *, stocked_elsewhere: StockedElsewhere | None = None
) -> Status:
    """Apply one event from the vendor-admin service and say what happened to it.

    `stocked_elsewhere`, when given, is how a product event learns that a variant it claims is
    tied to another product by stock. Without it only the catalog's own rows are checked.
    """
    event_id = _event_id(envelope)
    event_type = envelope.get("type")
    handler = _HANDLERS.get(event_type) if isinstance(event_type, str) else None
    if handler is None or not isinstance(event_type, str):
        raise ApplicationError("Unknown event type", {"code": "unknown_event_type"})
    payload = envelope.get("payload")
    if not isinstance(payload, dict):
        raise ApplicationError("Event has no payload", {"code": "invalid_event"})
    # Before anything else touches the payload: the whole of it is stored (in the inbox), so a NUL
    # or a NaN anywhere in it, even in a field nobody reads, would fail the insert.
    try:
        check_json_shape(payload, max_depth=MAX_PAYLOAD_DEPTH, name="payload")
    except ValueError as error:
        raise _refused([str(error)]) from None
    _check_aggregate(event_type, envelope.get("aggregate"), payload)
    received = Received(version=_version(envelope), occurred_at=_occurred_at(envelope))

    try:
        with transaction.atomic():
            try:
                with transaction.atomic():  # savepoint: a duplicate must not poison the outer one
                    inbox = InboxEvent.objects.create(
                        event_id=event_id,
                        type=event_type,
                        producer=str(envelope.get("producer", ""))[:40],
                        version=received.version,
                        payload=payload,
                        outcome=InboxEvent.Outcome.ACCEPTED,
                    )
            except IntegrityError:
                return _repeat_of(event_id, event_type, received.version, payload)
            applied = handler(payload, received, stocked_elsewhere)
            if not applied:
                inbox.outcome = InboxEvent.Outcome.STALE
                inbox.save(update_fields=["outcome"])
            return "accepted" if applied else "stale"
    except ValidationError as error:
        raise _refused(_problems(error)) from error
    except (DataError, OverflowError) as error:
        # The one place that catches these, on purpose. The checks above and in the payload models
        # are meant to make a value the database cannot take impossible to get this far. If one is
        # missed, a 500 would make the sender retry the same event until it is marked failed for
        # good. Here the transaction has already been rolled back (the inbox row too), so the
        # event is refused whole as invalid, like any other bad payload, and the sender can fix it
        # and resend under the same id. Anywhere broader this would hide real bugs.
        raise _refused(["a value in the event cannot be stored"]) from error


# Each event type's aggregate, and the payload field that names it (the aggregate id).
_AGGREGATES: dict[str, tuple[str, str]] = {
    "product.published": ("product", "product_id"),
    "product.unpublished": ("product", "product_id"),
    "vendor.status_changed": ("vendor", "vendor_id"),
    "vendor.commission_changed": ("vendor", "vendor_id"),
    "brand_profile.published": ("brand_profile", "vendor_id"),
    "brand_profile.unpublished": ("brand_profile", "vendor_id"),
}


def _check_aggregate(event_type: str, aggregate: Any, payload: dict[str, Any]) -> None:
    """The envelope's `aggregate` must name what the payload is about. A mismatch is a broken
    sender; applying it would version one aggregate by another's counter."""
    kind, id_field = _AGGREGATES[event_type]
    if not isinstance(aggregate, dict) or aggregate.get("type") != kind:
        raise _refused([f"aggregate.type: must be {kind!r} for {event_type}"])
    if str(aggregate.get("id", "")).lower() != str(payload.get(id_field, "")).lower():
        raise _refused([f"aggregate.id: must equal payload.{id_field}"])


def _version(envelope: dict[str, Any]) -> int:
    version = envelope.get("version")
    if isinstance(version, bool) or not isinstance(version, int) or not 1 <= version <= INT4_MAX:
        raise _refused([f"version: a whole number from 1 to {INT4_MAX}"])
    return version


def _repeat_of(
    event_id: uuid.UUID, event_type: str, version: int, payload: dict[str, Any]
) -> Status:
    """An event id already received. The same event again is a harmless duplicate; another event
    under the same id is refused (409), since accepting it would silently drop it."""
    first = InboxEvent.objects.get(pk=event_id)
    if (first.type, first.version, first.payload) == (event_type, version, payload):
        return "duplicate"
    raise ApplicationError(
        "This event id was already used for a different event",
        {"code": "idempotency_conflict", "eventId": str(event_id)},
    )


def _refused(problems: list[str]) -> ApplicationError:
    return ApplicationError(
        "Invalid event payload",
        {"code": "invalid_event", "problems": problem_lines(problems)},
    )


def _problems(error: ValidationError) -> list[str]:
    lines = []
    for problem in error.errors():
        where = ".".join(str(part) for part in problem["loc"])
        lines.append(f"{where}: {problem['msg']}" if where else problem["msg"])
    return lines


# --- products ---------------------------------------------------------------------------------

# Advisory locks (taken for the length of the transaction) have a two-number key. These are the
# first numbers: the second tells which product, or nothing for the one lock on variant claims.
_PRODUCT_LOCK = 0x70726F64
_VARIANT_CLAIMS_LOCK = 0x76617269


def _advisory_lock(first: int, second: int) -> None:
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s, %s)", [first, second])


def _lock_product(product_id: uuid.UUID) -> None:
    """Make events about one product take turns.

    Locking the product's row does it when there is a row, but the cases that matter most are
    the ones where there is none yet: an unpublish and an older publish for a product Core has
    not seen, arriving together, would each look, find nothing, and each write. Both would
    succeed and the product would be left on sale. Two products that share the lowest 31 bits of
    their id share a lock, which only costs a short wait.
    """
    _advisory_lock(_PRODUCT_LOCK, product_id.int & 0x7FFFFFFF)


def _lock_variant_claims() -> None:
    """Make events that take on new variant ids take turns, so two products cannot both claim
    the same new id: neither would see the other's uncommitted row. A product that changes only
    its title or its price claims nothing new and does not wait here."""
    _advisory_lock(_VARIANT_CLAIMS_LOCK, 0)


def _held_by_other_products(product_id: uuid.UUID, variant_ids: set[str]) -> QuerySet[CatalogItem]:
    """The products other than this one that hold any of these variant ids (a hidden product
    still holds its variants). One containment test per id, which the GIN index on `variants`
    answers; there is no scan of the catalog."""
    holds = reduce(or_, (Q(variants__contains=[{"id": variant_id}]) for variant_id in variant_ids))
    return CatalogItem.objects.filter(holds).exclude(pk=product_id)


def _check_owner(item: CatalogItem, vendor_id: uuid.UUID | None) -> None:
    """An event may only touch a vendor's own product. A scraped item is not a vendor's, and a
    product belongs to the vendor that first published it, whatever a later event says. Checked
    whatever the version: an old event from the wrong vendor is refused, not waved through as
    stale."""
    if item.source != CatalogItem.Source.VENDOR:
        raise _refused(["product_id: this is not a vendor product"])
    if vendor_id is not None and item.vendor_id != vendor_id:
        raise _refused(["vendor_id: this product belongs to another vendor"])


def _claim_variants(
    item: CatalogItem | None, data: ProductPublished, stocked_elsewhere: StockedElsewhere | None
) -> None:
    """Refuse a variant id that another product already holds, or has stock for: a cart line is
    resolved by variant id alone, so a second holder would price the line by one vendor and take
    the stock of another.

    Holding is not only what a product lists now. A product that dropped a variant (republished
    without it) no longer lists it, but its stock row, reservations and old orders stay, so
    `stocked_elsewhere` names the new ids that have stock under another product. A variant id
    never moves: not to another vendor's product, and not to another product of the same vendor
    (that one gets a new variant id). The same product may take its own back.
    """
    wanted = {str(v.variant_id) for v in data.variants}
    held = {v.get("id") for v in item.variants if isinstance(v, dict)} if item else set()
    new = wanted - held  # ids this product already holds were checked when it took them
    if not new:
        return
    _lock_variant_claims()
    taken: set[str] = set()
    for other in _held_by_other_products(data.product_id, new).only("variants")[:5]:
        taken |= new & {v.get("id") for v in other.variants if isinstance(v, dict)}
    if stocked_elsewhere is not None:  # asked under the same lock, so the answer cannot go stale
        taken |= stocked_elsewhere(data.product_id, new)
    if taken:
        raise _refused(
            [f"variants: {variant_id} belongs to another product" for variant_id in sorted(taken)]
        )


def _forget_older_unpublish(product_id: uuid.UUID, version: int) -> bool:
    """False if an unpublish at this version or above is remembered, so the event is stale.
    Otherwise the event is a real republish: forget the older unpublish and carry on."""
    tombstone = ProductTombstone.objects.select_for_update().filter(pk=product_id).first()
    if tombstone is None:
        return True
    if version <= tombstone.version:
        return False
    tombstone.delete()
    return True


def _remember_unpublish(product_id: uuid.UUID, version: int) -> bool:
    """An unpublish for a product Core has not seen: there is nothing to hide, but the fact is
    kept so an older publish arriving later cannot bring the product back. False if an even
    newer unpublish is already kept (this one is stale)."""
    tombstone = ProductTombstone.objects.select_for_update().filter(pk=product_id).first()
    if tombstone is None:
        ProductTombstone.objects.create(product_id=product_id, version=version)
        return True
    if version <= tombstone.version:
        return False
    tombstone.version = version
    tombstone.save(update_fields=["version"])
    return True


def _handle_published(
    payload: dict[str, Any],
    received: Received,
    stocked_elsewhere: StockedElsewhere | None,
) -> bool:
    data = ProductPublished.model_validate(payload)
    _lock_product(data.product_id)
    # The vendor's row next, so that this publish and a commission change or a brand profile for
    # the vendor queue instead of passing each other. The product carries copies of the vendor's
    # rate and brand name: without this lock a change that commits between reading them and
    # inserting a NEW product cannot see the product (it is not committed), so the product would
    # keep the old values for ever.
    #
    # Lock order, everywhere: the product (advisory lock), then the vendor's row, then the
    # product's row. A commission change or a brand profile takes the vendor's row and then
    # updates all the vendor's products, so a publish that took a product row first and the
    # vendor's row second could wait for it while it waits for the publish. Unpublish takes the
    # product and its row but never the vendor's, and a status event takes only the vendor's, so
    # neither can close a cycle (tests/test_vendor_state.py checks the order from the SQL each
    # handler runs).
    #
    # `_locked_vendor_state` creates the row when there is none. A default row (approved, no rate,
    # both versions 0) means what no row means: only statuses other than approved are looked for
    # (selectors._blocked_vendors, and the partial index vendor_state_blocked_idx), no rate means
    # the product cannot be bought yet, and every real event is newer than 0. A refused event
    # rolls the row back with everything else.
    vendor = _locked_vendor_state(data.vendor_id)
    item = CatalogItem.objects.select_for_update().filter(pk=data.product_id).first()
    if item is None:
        if not _forget_older_unpublish(data.product_id, received.version):
            return False
    else:
        _check_owner(item, data.vendor_id)
        if received.version <= item.version:
            return False
    _claim_variants(item, data, stocked_elsewhere)
    # Read while holding the vendor's row, which every brand profile event takes first.
    profile = BrandProfile.objects.filter(pk=data.vendor_id, published=True).first()
    images = sorted(data.images, key=lambda i: i.position)
    prices = [v.price_paise for v in data.variants]
    fields: dict[str, Any] = {
        "source": CatalogItem.Source.VENDOR,
        "vendor_id": data.vendor_id,
        "vendor_name": profile.brand_name if profile else "",
        "commission_bps": vendor.commission_bps,  # None until the vendor's rate is known
        "title": data.title,
        "description": data.description,
        "category_slug": category_slug(data.category),
        "category_name": data.category,
        "gender": data.gender,
        "fabric": data.fabric,
        "attributes": _attributes(data),
        "min_price_paise": min(prices),
        "max_price_paise": max(prices),
        "images": [i.model_dump() for i in images],
        "variants": [
            {
                "id": str(v.variant_id),
                "sku": v.sku,
                "size": v.size,
                "color": v.color,
                "price_paise": v.price_paise,
                "mrp_paise": v.mrp_paise,
            }
            for v in data.variants
        ],
        "returnable": data.returnable,
        "return_window_days": data.return_window_days or 0,
        # Shown only with its brand's name: without a published profile it waits, unseen.
        "status": CatalogItem.Status.APPROVED if profile else CatalogItem.Status.AWAITING_PROFILE,
        "version": received.version,
        "source_updated_at": received.occurred_at,
    }
    if item is None:
        item = CatalogItem(pk=data.product_id, **fields)
    else:
        for name, value in fields.items():
            setattr(item, name, value)
    # Only an approved product that already has an embedding may be shown. A product republished
    # after being hidden keeps its old embedding, so it comes straight back. One waiting for its
    # brand profile is embedded anyway, so it is ready the moment the profile arrives.
    first_image = images[0].url if images else ""
    embedded_from = _embedded_from(item)
    item.feed_eligible = embedded_from is not None and item.status == CatalogItem.Status.APPROVED
    item.save()
    variant_stock_relist(item)
    if first_image and first_image != embedded_from:
        _embed_after_commit(item.pk)
    return True


def _attributes(data: ProductPublished) -> dict[str, Any]:
    """What the contract sends that has no column of its own: kept, but only when given."""
    extra = {
        "subcategory": data.subcategory,
        "sku": data.sku,
        "weight_grams": data.weight_grams,
        "size_group": data.size_group,
    }
    return {name: value for name, value in extra.items() if value}


def _handle_unpublished(
    payload: dict[str, Any],
    received: Received,
    stocked_elsewhere: StockedElsewhere | None,
) -> bool:
    data = ProductUnpublished.model_validate(payload)
    _lock_product(data.product_id)
    item = CatalogItem.objects.select_for_update().filter(pk=data.product_id).first()
    if item is None:
        return _remember_unpublish(data.product_id, received.version)
    _check_owner(item, data.vendor_id)
    if received.version <= item.version:
        return False
    item.status = CatalogItem.Status.HIDDEN
    item.feed_eligible = False
    item.version = received.version
    item.source_updated_at = received.occurred_at
    item.save()
    return True


# --- vendors ----------------------------------------------------------------------------------


def _locked_vendor_state(vendor_id: uuid.UUID) -> VendorState:
    """The vendor's row, locked, created first if this is the first we hear of the vendor.

    Two first events for the same vendor can arrive together: both try to insert, the loser's
    insert fails on the primary key (inside a savepoint, so the surrounding transaction survives)
    and it then locks the winner's row like any later event would.
    """
    state = VendorState.objects.select_for_update().filter(pk=vendor_id).first()
    if state is not None:
        return state
    try:
        with transaction.atomic():
            VendorState.objects.create(vendor_id=vendor_id)
    except IntegrityError:
        pass  # someone else created it a moment ago
    return VendorState.objects.select_for_update().get(pk=vendor_id)


def _handle_vendor_status(
    payload: dict[str, Any],
    received: Received,
    stocked_elsewhere: StockedElsewhere | None,
) -> bool:
    data = VendorStatusChanged.model_validate(payload)
    state = _locked_vendor_state(data.vendor_id)
    if received.version <= state.status_version:
        return False
    state.status = data.status
    state.status_version = received.version
    state.save(update_fields=["status", "status_version", "updated_at"])
    return True


def _handle_vendor_commission(
    payload: dict[str, Any],
    received: Received,
    stocked_elsewhere: StockedElsewhere | None,
) -> bool:
    data = VendorCommissionChanged.model_validate(payload)
    state = _locked_vendor_state(data.vendor_id)
    if received.version <= state.commission_version:
        return False
    state.commission_bps = data.commission_bps
    state.commission_effective_from = data.effective_from
    state.commission_version = received.version
    state.save(
        update_fields=[
            "commission_bps",
            "commission_effective_from",
            "commission_version",
            "updated_at",
        ]
    )
    # New orders read the rate from the product. Orders already placed keep the rate they were
    # priced with (it is copied onto the order).
    CatalogItem.objects.filter(vendor_id=data.vendor_id).update(commission_bps=data.commission_bps)
    return True


# --- brand profiles ---------------------------------------------------------------------------


def _locked_brand_profile(vendor_id: uuid.UUID) -> BrandProfile:
    """The vendor's brand profile row, locked, made (unpublished, version 0) if there is none.
    The caller already holds the vendor's row, so two events for one brand cannot both insert."""
    profile, _ = BrandProfile.objects.select_for_update().get_or_create(vendor_id=vendor_id)
    return profile


def _handle_brand_published(
    payload: dict[str, Any],
    received: Received,
    stocked_elsewhere: StockedElsewhere | None,
) -> bool:
    data = BrandProfilePublished.model_validate(payload)
    _locked_vendor_state(data.vendor_id)  # first, as everywhere: see _handle_published
    profile = _locked_brand_profile(data.vendor_id)
    if received.version <= profile.version:
        return False
    profile.published = True
    profile.slug = data.slug
    profile.brand_name = data.brand_name
    profile.tagline = data.tagline
    profile.about = data.about
    profile.logo_url = data.logo_url or ""
    profile.banner_url = data.banner_url or ""
    profile.website_url = data.website_url or ""
    profile.instagram_handle = data.instagram_handle
    profile.categories = data.categories
    profile.price_min_paise = data.price_range.min_paise
    profile.price_max_paise = data.price_range.max_paise
    profile.city = data.city
    profile.sells = data.sells or ""
    profile.size_charts = {
        chart.size_group: {"measurements": chart.measurements, "photo_url": chart.photo_url or ""}
        for chart in data.size_charts
    }
    profile.version = received.version
    profile.published_at = data.published_at
    profile.save()
    products = CatalogItem.objects.filter(vendor_id=data.vendor_id)
    # Every card and every new order shows this name. Orders already placed keep their copy.
    products.update(vendor_name=data.brand_name)
    # Products that waited for this profile can now be shown; into the feed once embedded.
    embedded = ProductEmbedding.objects.filter(product=OuterRef("pk"))
    products.filter(status=CatalogItem.Status.AWAITING_PROFILE).update(
        status=CatalogItem.Status.APPROVED, feed_eligible=Exists(embedded)
    )
    return True


def _handle_brand_unpublished(
    payload: dict[str, Any],
    received: Received,
    stocked_elsewhere: StockedElsewhere | None,
) -> bool:
    data = BrandProfileUnpublished.model_validate(payload)
    _locked_vendor_state(data.vendor_id)
    profile = _locked_brand_profile(data.vendor_id)
    if received.version <= profile.version:
        return False
    profile.published = False
    profile.version = received.version
    profile.save(update_fields=["published", "version", "updated_at"])
    # Without its brand page a product is not shown, as when the profile never arrived. A product
    # the vendor unpublished stays hidden; one published later waits again.
    CatalogItem.objects.filter(vendor_id=data.vendor_id, status=CatalogItem.Status.APPROVED).update(
        status=CatalogItem.Status.AWAITING_PROFILE, feed_eligible=False
    )
    return True


_HANDLERS: dict[str, Handler] = {
    "brand_profile.published": _handle_brand_published,
    "brand_profile.unpublished": _handle_brand_unpublished,
    "product.published": _handle_published,
    "product.unpublished": _handle_unpublished,
    "vendor.status_changed": _handle_vendor_status,
    # Proposed by Core as an addition to the contract (contracts/README.md).
    "vendor.commission_changed": _handle_vendor_commission,
}


def _embedded_from(item: CatalogItem) -> str | None:
    """The image URL the item's current embedding was made from, or None if it has none."""
    if item._state.adding:
        return None
    return item.embedding.source_image_url if hasattr(item, "embedding") else None


def _embed_after_commit(product_id: uuid.UUID) -> None:
    from shazlo.catalog.tasks import embed_product  # tasks import services; avoid a cycle

    transaction.on_commit(lambda: embed_product.delay(str(product_id)))


def _event_id(envelope: dict[str, Any]) -> uuid.UUID:
    try:
        return uuid.UUID(str(envelope["event_id"]))
    except (KeyError, ValueError) as error:
        raise ApplicationError("Event has no valid id", {"code": "invalid_event"}) from error


def _occurred_at(envelope: dict[str, Any]) -> datetime | None:
    """When the sender says it happened, or None if it did not say (or not in a form we read).
    A time Core could store but never read back is refused: a product keeps it."""
    try:
        moment = datetime.fromisoformat(str(envelope["occurred_at"]))
    except (KeyError, ValueError):
        return None
    try:
        storable_moment(moment)
    except ValueError as error:
        raise _refused([f"occurred_at: {error}"]) from None
    return moment
