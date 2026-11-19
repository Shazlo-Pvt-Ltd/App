"""Stock counts, from the vendor-admin service (docs/05-api-design.md section 8.2).

A count carries the version the caller last saw. If the stock changed since (an order reserved
some, another count came in) the call is refused with the current version and the caller looks
again, so a stale screen can never overwrite a newer number. A vendor user is scoped to its own
variants; another vendor's look missing (a `not_found` for one count, and in a bulk call that
row's `not_found` inside the 200).
"""

import uuid
from typing import Any

from django.http import HttpRequest
from ninja import Router, Status

from shazlo.api.internal.actors import command_actor, log_command, vendor_scope
from shazlo.api.internal.idempotency import Answer, idempotency_key, run_once
from shazlo.api.internal.schemas import (
    BulkInventoryResult,
    InventoryRowResult,
    InventoryState,
    StockBulkIn,
    StockRow,
    StockSetIn,
    inventory_state,
)
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.inventory import stock_lock, stock_set

router = Router(tags=["stock commands"])


# {uuid:...} so that "bulk" below can never be taken for a variant id (and answered 405).
@router.put("/inventory/{uuid:variant_id}", response=InventoryState)
def set_stock(request: HttpRequest, variant_id: uuid.UUID, body: StockSetIn) -> InventoryState:
    actor = command_actor(request)
    row = stock_set(
        variant_id,
        body.on_hand,
        expected_version=body.expected_version,
        vendor_id=vendor_scope(actor, body.vendor_id),
    )
    log_command("set stock", actor, variant_id)
    return inventory_state(row)


@router.post("/inventory/bulk", response=BulkInventoryResult, exclude_none=True)
def set_stock_bulk(request: HttpRequest, body: StockBulkIn) -> Status[dict[str, Any]]:
    """Set many counts. Each row stands alone: one that fails (a stale version, a count below
    what is reserved) is reported in its own result and does not stop the others.

    The rows are locked together, lowest variant id first, before any is changed, and applied in
    that order, whatever order the caller listed them in. Checkout locks stock rows in the same
    order, so the two queue behind each other. Locking in the caller's order, one row at a time
    and holding each to the end, let two calls (or a call and a checkout) wait on each other for
    ever. The results still come back in the caller's order.

    The 200 is a successful answer, failed rows included, so it is what the `Idempotency-Key`
    keeps: the same key returns it again, and a corrected body under the same key is a conflict.
    A caller retries only the failed rows under a new key."""
    actor = command_actor(request)
    vendor_id = vendor_scope(actor, body.vendor_id)
    key = idempotency_key(request, required=True)

    def command() -> Answer:
        ordered = sorted(body.rows, key=lambda row: str(row.variant_id))  # as lock_order sorts
        stock_lock((row.variant_id for row in ordered), vendor_id=vendor_id)
        outcomes = {row.variant_id: _set_row(row, vendor_id) for row in ordered}
        results = [outcomes[row.variant_id] for row in body.rows]  # a variant is listed only once
        log_command("set stock in bulk", actor, f"{len(results)} rows")
        return 200, {"results": [r.model_dump(mode="json", exclude_none=True) for r in results]}

    status, answer = run_once(request, key, command)
    return Status(status, answer)


def _set_row(row: StockRow, vendor_id: uuid.UUID | None) -> InventoryRowResult:
    try:
        stock = stock_set(
            row.variant_id,
            row.on_hand,
            expected_version=row.expected_version,
            vendor_id=vendor_id,
        )
    except ApplicationError as error:
        details = {key: value for key, value in error.extra.items() if key != "code"}
        return InventoryRowResult(
            variant_id=row.variant_id,
            ok=False,
            code=str(error.extra.get("code", "")),
            extra=details or None,
        )
    return InventoryRowResult(variant_id=row.variant_id, ok=True, state=inventory_state(stock))
