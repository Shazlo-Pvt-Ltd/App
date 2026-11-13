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
"""

import uuid
from datetime import datetime
from typing import Any, Literal

from django.db import IntegrityError, transaction
from pydantic import BaseModel, Field, ValidationError, model_validator

from shazlo.catalog.models import CatalogItem, InboxEvent, VendorState
from shazlo.core.exceptions import ApplicationError

Status = Literal["accepted", "duplicate", "stale"]


class _Image(BaseModel):
    url: str = Field(min_length=1, max_length=500)
    angle: str = ""
    position: int = Field(ge=0, default=0)


class _Variant(BaseModel):
    variant_id: uuid.UUID
    size: str = ""
    color: str = ""
    price_paise: int = Field(ge=0)
    mrp_paise: int = Field(ge=0)
    is_active: bool = True


class ProductPublished(BaseModel):
    """The payload of product.published and product.updated (they are the same shape)."""

    product_id: uuid.UUID
    vendor_id: uuid.UUID
    vendor_name: str = Field(max_length=120)
    commission_bps: int = Field(ge=0, le=10000)
    title: str = Field(min_length=1, max_length=200)
    description: str = ""
    category_slug: str = Field(min_length=1, max_length=80)
    category_name: str = Field(min_length=1, max_length=120)
    gender: Literal["women", "men", "unisex"]
    fabric: str = Field(default="", max_length=80)
    attributes: dict[str, Any] = {}
    min_price_paise: int = Field(ge=0)
    max_price_paise: int = Field(ge=0)
    images: list[_Image] = []
    variants: list[_Variant] = []
    returnable: bool = False
    return_window_days: int = Field(ge=0, le=32767, default=0)
    version: int = Field(ge=1)

    @model_validator(mode="after")
    def _prices_in_order(self) -> "ProductPublished":
        if self.min_price_paise > self.max_price_paise:
            raise ValueError("min_price_paise is above max_price_paise")
        return self


class ProductUnpublished(BaseModel):
    product_id: uuid.UUID
    reason: Literal["archived", "back_in_review", "rejected_after_approval", "vendor_suspended"]
    version: int = Field(ge=1)


class VendorStatusChanged(BaseModel):
    vendor_id: uuid.UUID
    status: Literal["applied", "under_review", "approved", "rejected", "suspended"]
    version: int = Field(ge=1)


class VendorCommissionChanged(BaseModel):
    vendor_id: uuid.UUID
    commission_bps: int = Field(ge=0, le=10000)
    effective_from: datetime
    version: int = Field(ge=1)


def event_receive(envelope: dict[str, Any]) -> Status:
    """Apply one event from the vendor-admin service and say what happened to it."""
    event_id = _event_id(envelope)
    event_type = envelope.get("type")
    handler = _HANDLERS.get(event_type) if isinstance(event_type, str) else None
    if handler is None or not isinstance(event_type, str):
        raise ApplicationError("Unknown event type", {"code": "unknown_event_type"})
    payload = envelope.get("payload")
    if not isinstance(payload, dict):
        raise ApplicationError("Event has no payload", {"code": "invalid_event"})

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
            applied = handler(payload, _occurred_at(envelope))
            if not applied:
                inbox.outcome = InboxEvent.Outcome.STALE
                inbox.save(update_fields=["outcome"])
            return "accepted" if applied else "stale"
    except ValidationError as error:
        problems = [f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in error.errors()]
        raise ApplicationError(
            "Invalid event payload", {"code": "invalid_event", "problems": problems}
        ) from error


def _handle_published(payload: dict[str, Any], occurred_at: datetime | None) -> bool:
    data = ProductPublished.model_validate(payload)
    item = CatalogItem.objects.select_for_update().filter(pk=data.product_id).first()
    if item is not None and data.version <= item.version:
        return False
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
    if first_image and first_image != embedded_from:
        _embed_after_commit(item.pk)
    return True


def _handle_unpublished(payload: dict[str, Any], occurred_at: datetime | None) -> bool:
    data = ProductUnpublished.model_validate(payload)
    item = CatalogItem.objects.select_for_update().filter(pk=data.product_id).first()
    if item is None:
        return True  # nothing to hide
    if data.version <= item.version:
        return False
    item.status = CatalogItem.Status.HIDDEN
    item.feed_eligible = False
    item.version = data.version
    item.source_updated_at = occurred_at
    item.save()
    return True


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


def _handle_vendor_status(payload: dict[str, Any], occurred_at: datetime | None) -> bool:
    data = VendorStatusChanged.model_validate(payload)
    state = _locked_vendor_state(data.vendor_id)
    if data.version <= state.status_version:
        return False
    state.status = data.status
    state.status_version = data.version
    state.save(update_fields=["status", "status_version", "updated_at"])
    return True


def _handle_vendor_commission(payload: dict[str, Any], occurred_at: datetime | None) -> bool:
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


_HANDLERS = {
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
    try:
        return datetime.fromisoformat(str(envelope["occurred_at"]))
    except (KeyError, ValueError):
        return None
