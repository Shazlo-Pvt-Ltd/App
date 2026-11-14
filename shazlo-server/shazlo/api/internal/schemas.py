"""The bodies of internal commands and their answers (contracts/internal-api.openapi.json).

Whole numbers are strict: money and stock arrive as JSON integers, never as "100" or 100.0,
which a lenient parser would accept and a second implementation might read differently.
Lengths match the database fields, so a value too long is refused instead of silently cut.
"""

import uuid
from typing import Annotated, Any, Literal

from ninja import Schema
from pydantic import Field

from shazlo.orders.models import Inventory, Order, Refund
from shazlo.orders.transitions import MAX_COURIER, MAX_TRACKING_REF

# Paise are whole rupees-and-hundredths: at least one for an amount that moves money.
Paise = Annotated[int, Field(strict=True, ge=1)]
Count = Annotated[int, Field(strict=True, ge=0)]

MAX_REASON = 200  # an order's history keeps this much of a reason
MAX_DECLINE_REASON = 300
MAX_REFUND_REASON = 300
MAX_PAYMENT_REFERENCE = 80
MAX_NOTE = 200
MAX_BULK_ROWS = 500
MAX_RESEND_IDS = 200


# --- answers ----------------------------------------------------------------------------------


class OrderState(Schema):
    order_id: uuid.UUID
    number: str
    vendor_id: uuid.UUID
    status: str
    payment_status: str
    courier: str
    tracking_ref: str
    version: int


def order_state(order: Order) -> OrderState:
    return OrderState(
        order_id=order.pk,
        number=order.number,
        vendor_id=order.vendor_id,
        status=order.status,
        payment_status=order.payment_status,
        courier=order.courier,
        tracking_ref=order.tracking_ref,
        version=order.version,
    )


class InventoryState(Schema):
    variant_id: uuid.UUID
    on_hand: int
    reserved: int
    available: int
    version: int


def inventory_state(row: Inventory) -> InventoryState:
    return InventoryState(
        variant_id=row.pk,
        on_hand=row.on_hand,
        reserved=row.reserved,
        available=row.on_hand - row.reserved,
        version=row.version,
    )


class RefundState(Schema):
    refund_id: uuid.UUID
    order_id: uuid.UUID
    status: str
    amount_paise: int


def refund_state(refund: Refund) -> RefundState:
    return RefundState(
        refund_id=refund.pk,
        order_id=refund.order_id,
        status=refund.status,
        amount_paise=refund.amount_paise,
    )


class InventoryRowResult(Schema):
    variant_id: uuid.UUID
    ok: bool
    code: str | None = None  # why this row failed
    extra: dict[str, Any] | None = None  # what to look at, e.g. the current version
    state: InventoryState | None = None  # the row after it was set


class BulkInventoryResult(Schema):
    results: list[InventoryRowResult]


class VersionItem(Schema):
    kind: Literal["order", "inventory"]
    id: uuid.UUID
    version: int


class VersionsOut(Schema):
    items: list[VersionItem]
    next_cursor: str | None


class ResendOut(Schema):
    queued: int


# --- requests ---------------------------------------------------------------------------------


class ConfirmIn(Schema):
    vendor_id: uuid.UUID | None = None  # required when the actor is a vendor user


class ShipIn(Schema):
    vendor_id: uuid.UUID | None = None
    courier_name: str = Field("", max_length=MAX_COURIER)
    tracking_ref: str = Field("", max_length=MAX_TRACKING_REF)


class CancelIn(Schema):
    reason: str = Field(min_length=1, max_length=MAX_REASON)
    vendor_id: uuid.UUID | None = None


class DeliverIn(Schema):
    note: str = Field("", max_length=MAX_NOTE)


class DeliveryIn(Schema):
    courier_name: str = Field("", max_length=MAX_COURIER)
    tracking_ref: str = Field("", max_length=MAX_TRACKING_REF)


class PaymentCollectedIn(Schema):
    amount_paise: Paise
    reference: str = Field("", max_length=MAX_PAYMENT_REFERENCE)


class RefundIn(Schema):
    amount_paise: Paise
    reason: str = Field(min_length=1, max_length=MAX_REFUND_REASON)


class ReturnDecisionIn(Schema):
    decision: Literal["approve", "decline"]
    reason: str = Field("", max_length=MAX_DECLINE_REASON)  # required when declining
    vendor_id: uuid.UUID | None = None


class StockSetIn(Schema):
    on_hand: Count
    expected_version: Count
    vendor_id: uuid.UUID | None = None


class StockRow(Schema):
    variant_id: uuid.UUID
    on_hand: Count
    expected_version: Count


class StockBulkIn(Schema):
    rows: list[StockRow] = Field(min_length=1, max_length=MAX_BULK_ROWS)
    vendor_id: uuid.UUID | None = None


class ResendIn(Schema):
    kind: Literal["order"]
    ids: list[uuid.UUID] = Field(min_length=1, max_length=MAX_RESEND_IDS)
