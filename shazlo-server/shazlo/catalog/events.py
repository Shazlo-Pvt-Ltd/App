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

import json
import uuid
from collections import Counter
from collections.abc import Callable
from datetime import datetime
from functools import reduce
from operator import or_
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

from django.db import DataError, IntegrityError, connection, transaction
from django.db.models import Q, QuerySet
from pydantic import (
    AfterValidator,
    BaseModel,
    Field,
    ValidationError,
    field_validator,
    model_validator,
)

from shazlo.catalog.models import CatalogItem, InboxEvent, ProductTombstone, VendorState
from shazlo.catalog.services import variant_stock_relist
from shazlo.core.exceptions import ApplicationError
from shazlo.core.storable import (
    INT2_MAX,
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
Handler = Callable[[dict[str, Any], datetime | None, StockedElsewhere | None], bool]

# --- how much an event may carry ---------------------------------------------------------------
# Every limit here is also in contracts/events/*.schema.json, and a test keeps the two in step.

# payload (1) > attributes (2) > a value (3) > a list inside it (4): real payloads stay below five.
# Deeper only ever means a broken or hostile sender.
MAX_PAYLOAD_DEPTH = 8
MAX_IMAGES = 20  # a product page shows a handful of photos
# A garment in 10 sizes and 20 colours is 200 variants, more than any real product has. Every
# stored variant adds entries to the GIN index on `variants`, so the bound limits that too.
MAX_VARIANTS = 200
MAX_IMAGE_POSITION = 1000
MAX_ATTRIBUTES = 50  # fit, neckline, sleeve, pattern, occasion, care ...
MAX_ATTRIBUTE_KEY = 80
MAX_ATTRIBUTES_BYTES = 8192  # as compact JSON: about a page of text per product
MAX_DESCRIPTION = 5000
MAX_ANGLE = 40
MAX_VARIANT_LABEL = 40  # OrderItem.size and OrderItem.color hold this many characters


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


class _Image(BaseModel):
    url: Annotated[Text, AfterValidator(_http_url)] = Field(min_length=1, max_length=500)
    angle: Text = Field(default="", max_length=MAX_ANGLE)
    position: int = Field(ge=0, le=MAX_IMAGE_POSITION, default=0)


class _Variant(BaseModel):
    variant_id: uuid.UUID
    size: Text = Field(default="", max_length=MAX_VARIANT_LABEL)
    color: Text = Field(default="", max_length=MAX_VARIANT_LABEL)
    price_paise: int = Field(ge=0, le=INT4_MAX)
    mrp_paise: int = Field(ge=0, le=INT4_MAX)
    is_active: bool = True


class ProductPublished(BaseModel):
    """The payload of product.published and product.updated (they are the same shape)."""

    product_id: uuid.UUID
    vendor_id: uuid.UUID
    vendor_name: Text = Field(max_length=120)
    commission_bps: int = Field(ge=0, le=10000)
    title: Text = Field(min_length=1, max_length=200)
    description: Text = Field(default="", max_length=MAX_DESCRIPTION)
    category_slug: Text = Field(min_length=1, max_length=80)
    category_name: Text = Field(min_length=1, max_length=120)
    gender: Literal["women", "men", "unisex"]
    fabric: Text = Field(default="", max_length=80)
    attributes: dict[str, Any] = Field(
        default={}, json_schema_extra={"maxProperties": MAX_ATTRIBUTES}
    )
    min_price_paise: int = Field(ge=0, le=INT4_MAX)
    max_price_paise: int = Field(ge=0, le=INT4_MAX)
    images: list[_Image] = Field(default=[], max_length=MAX_IMAGES)
    variants: list[_Variant] = Field(default=[], max_length=MAX_VARIANTS)
    returnable: bool = False
    return_window_days: int = Field(ge=0, le=INT2_MAX, default=0)
    version: int = Field(ge=1, le=INT4_MAX)

    @field_validator("attributes")
    @classmethod
    def _attributes_are_small(cls, attributes: dict[str, Any]) -> dict[str, Any]:
        if len(attributes) > MAX_ATTRIBUTES:
            raise ValueError(f"at most {MAX_ATTRIBUTES} attributes")
        if any(len(key) > MAX_ATTRIBUTE_KEY for key in attributes):
            raise ValueError(f"an attribute name is longer than {MAX_ATTRIBUTE_KEY} characters")
        # `event_receive` has already limited the nesting, so dumping cannot recurse far.
        size = len(json.dumps(attributes, separators=(",", ":"), ensure_ascii=False).encode())
        if size > MAX_ATTRIBUTES_BYTES:
            raise ValueError(f"attributes take more than {MAX_ATTRIBUTES_BYTES} bytes as JSON")
        return attributes

    @model_validator(mode="after")
    def _prices_in_order(self) -> "ProductPublished":
        if self.min_price_paise > self.max_price_paise:
            raise ValueError("min_price_paise is above max_price_paise")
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
    reason: Literal["archived", "back_in_review", "rejected_after_approval", "vendor_suspended"]
    version: int = Field(ge=1, le=INT4_MAX)


class VendorStatusChanged(BaseModel):
    vendor_id: uuid.UUID
    status: Literal["applied", "under_review", "approved", "rejected", "suspended"]
    version: int = Field(ge=1, le=INT4_MAX)


class VendorCommissionChanged(BaseModel):
    vendor_id: uuid.UUID
    commission_bps: int = Field(ge=0, le=10000)
    effective_from: Moment
    version: int = Field(ge=1, le=INT4_MAX)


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
    occurred_at = _occurred_at(envelope)

    try:
        with transaction.atomic():
            try:
                with transaction.atomic():  # savepoint: a duplicate must not poison the outer one
                    inbox = InboxEvent.objects.create(
                        event_id=event_id,
                        type=event_type,
                        producer=str(envelope.get("producer", ""))[:40],
                        payload=payload,
                        outcome=InboxEvent.Outcome.ACCEPTED,
                    )
            except IntegrityError:
                return "duplicate"
            applied = handler(payload, occurred_at, stocked_elsewhere)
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
    without it, or marked it inactive) no longer lists it, but its stock row, reservations and old
    orders stay, so `stocked_elsewhere` names the new ids that have stock under another product.
    A variant id never moves: not to another vendor's product, and not to another product of the
    same vendor (that one gets a new variant id). The same product may take its own back.
    """
    wanted = {str(v.variant_id) for v in data.variants if v.is_active}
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
    occurred_at: datetime | None,
    stocked_elsewhere: StockedElsewhere | None,
) -> bool:
    data = ProductPublished.model_validate(payload)
    _lock_product(data.product_id)
    # The vendor's row next, so that this publish and a commission change for the vendor queue
    # instead of passing each other. The product carries a copy of the vendor's rate: without
    # this lock a change that commits between reading the rate and inserting a NEW product cannot
    # see the product (it is not committed), so the product keeps the old rate for ever.
    #
    # Lock order, everywhere: the product (advisory lock), then the vendor's row, then the
    # product's row. A commission change takes the vendor's row and then updates all the vendor's
    # products, so a publish that took a product row first and the vendor's row second could wait
    # for the change while the change waits for it. Unpublish takes the product and its row but
    # never the vendor's, and a status event takes only the vendor's, so neither can close a
    # cycle (tests/test_vendor_state.py checks the order from the SQL each handler runs).
    #
    # `_locked_vendor_state` creates the row when there is none. A default row (approved, no rate,
    # both versions 0) means what no row means: only statuses other than approved are looked for
    # (selectors._blocked_vendors, and the partial index vendor_state_blocked_idx), a missing rate
    # falls back to the event's (`_commission_for`), and every real event is newer than 0. A
    # refused event rolls the row back with everything else.
    _locked_vendor_state(data.vendor_id)
    item = CatalogItem.objects.select_for_update().filter(pk=data.product_id).first()
    if item is None:
        if not _forget_older_unpublish(data.product_id, data.version):
            return False
    else:
        _check_owner(item, data.vendor_id)
        if data.version <= item.version:
            return False
    _claim_variants(item, data, stocked_elsewhere)
    images = sorted(data.images, key=lambda i: i.position)
    fields: dict[str, Any] = {
        "source": CatalogItem.Source.VENDOR,
        "vendor_id": data.vendor_id,
        "vendor_name": data.vendor_name,
        "commission_bps": _commission_for(data.vendor_id, data.commission_bps),
        "title": data.title,
        "description": data.description,
        "category_slug": data.category_slug,
        "category_name": data.category_name,
        "gender": data.gender,
        "fabric": data.fabric,
        "attributes": data.attributes,
        "min_price_paise": data.min_price_paise,
        "max_price_paise": data.max_price_paise,
        "images": [i.model_dump() for i in images],
        "variants": [
            {
                "id": str(v.variant_id),
                "size": v.size,
                "color": v.color,
                "price_paise": v.price_paise,
                "mrp_paise": v.mrp_paise,
            }
            for v in data.variants
            if v.is_active
        ],
        "returnable": data.returnable,
        "return_window_days": data.return_window_days,
        "status": CatalogItem.Status.APPROVED,
        "version": data.version,
        "source_updated_at": occurred_at,
    }
    if item is None:
        item = CatalogItem(pk=data.product_id, **fields)
    else:
        for name, value in fields.items():
            setattr(item, name, value)
    # Only a product that already has an embedding may be shown. A product republished after
    # being hidden keeps its old embedding, so it comes straight back.
    first_image = images[0].url if images else ""
    embedded_from = _embedded_from(item)
    item.feed_eligible = embedded_from is not None
    item.save()
    variant_stock_relist(item)
    if first_image and first_image != embedded_from:
        _embed_after_commit(item.pk)
    return True


def _handle_unpublished(
    payload: dict[str, Any],
    occurred_at: datetime | None,
    stocked_elsewhere: StockedElsewhere | None,
) -> bool:
    data = ProductUnpublished.model_validate(payload)
    _lock_product(data.product_id)
    item = CatalogItem.objects.select_for_update().filter(pk=data.product_id).first()
    if item is None:
        return _remember_unpublish(data.product_id, data.version)
    _check_owner(item, None)
    if data.version <= item.version:
        return False
    item.status = CatalogItem.Status.HIDDEN
    item.feed_eligible = False
    item.version = data.version
    item.source_updated_at = occurred_at
    item.save()
    return True


# --- vendors ----------------------------------------------------------------------------------


def _commission_for(vendor_id: uuid.UUID, rate_in_event: int) -> int:
    """The rate a vendor's product carries. Once a commission event has set the vendor's rate, that
    wins over the copy inside a product event: the copy was made when the event was written, and
    an old one arriving late must not undo a newer change (a vendor's products would then carry
    different rates, and checkout refuses a vendor whose lines do)."""
    rate = VendorState.objects.filter(pk=vendor_id).values_list("commission_bps", flat=True).first()
    return rate if rate is not None else rate_in_event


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
    occurred_at: datetime | None,
    stocked_elsewhere: StockedElsewhere | None,
) -> bool:
    data = VendorStatusChanged.model_validate(payload)
    state = _locked_vendor_state(data.vendor_id)
    if data.version <= state.status_version:
        return False
    state.status = data.status
    state.status_version = data.version
    state.save(update_fields=["status", "status_version", "updated_at"])
    return True


def _handle_vendor_commission(
    payload: dict[str, Any],
    occurred_at: datetime | None,
    stocked_elsewhere: StockedElsewhere | None,
) -> bool:
    data = VendorCommissionChanged.model_validate(payload)
    state = _locked_vendor_state(data.vendor_id)
    if data.version <= state.commission_version:
        return False
    state.commission_bps = data.commission_bps
    state.commission_effective_from = data.effective_from
    state.commission_version = data.version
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


_HANDLERS: dict[str, Handler] = {
    "product.published": _handle_published,
    "product.updated": _handle_published,
    "product.unpublished": _handle_unpublished,
    "vendor.status_changed": _handle_vendor_status,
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
