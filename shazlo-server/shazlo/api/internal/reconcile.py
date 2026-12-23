"""Reconciliation with the vendor-admin service (docs/architecture.md section 7.6).

Events can be lost, and a missed one leaves the two services disagreeing without either knowing.
So each night both sides compare:
- the vendor-admin service asks for Core's version of every order and stock row (`GET /versions`
  with `kind`), compares them with its own, and asks Core to send the orders it is behind on
  (`POST /resend`);
- the vendor portal asks what Core holds of what it published (`GET /versions` with
  `aggregate_type`, its own signing, contracts/README.md) and re-sends anything Core is behind on.
"""

import base64
import json
import uuid
from typing import Annotated, Any

from django.http import HttpRequest
from ninja import Router, Status
from pydantic import Field

from shazlo.api.internal.actors import admin_only, command_actor, log_command
from shazlo.api.internal.auth import SERVICE_VENDOR_PORTAL, InternalCaller, VersionsAuth
from shazlo.api.internal.idempotency import Answer, idempotency_key, run_once
from shazlo.api.internal.schemas import (
    HeldVersionItem,
    HeldVersionsOut,
    ResendIn,
    ResendOut,
    VersionItem,
    VersionsOut,
)
from shazlo.catalog.selectors import AGGREGATE_TYPES, AggregateType, HeldCursor, held_versions
from shazlo.core.exceptions import ApplicationError
from shazlo.core.storable import Text
from shazlo.orders.resend import orders_resend
from shazlo.orders.selectors import VERSION_KINDS, VersionCursor, versions_page

router = Router(tags=["reconciliation"])

PAGE_SIZE = 500
HELD_PAGE_DEFAULT = 200  # the vendor portal's contract: 200 unless it asks, at most 500
# A cursor this API hands out is about 100 characters, and `order,inventory` is the longest kind.
MAX_CURSOR = 200
MAX_KIND = 40


def _invalid(field: str, message: str) -> ApplicationError:
    return ApplicationError(
        "Invalid request", {"code": "validation_error", "fields": {field: message}}
    )


def _kinds(value: str) -> list[str]:
    """`order,inventory` (or nothing, for both)."""
    asked = [part.strip() for part in value.split(",") if part.strip()]
    unknown = [kind for kind in asked if kind not in VERSION_KINDS]
    if unknown:
        raise _invalid("kind", f"Use {' and/or '.join(VERSION_KINDS)}, not {unknown[0]!r}")
    return asked or list(VERSION_KINDS)


def _encode(cursor: VersionCursor) -> str:
    raw = json.dumps({"kind": cursor.kind, "id": str(cursor.id)}).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode(value: str) -> VersionCursor:
    """The cursor this API handed out, or a validation error: callers must treat it as opaque.

    Whatever the caller sends is untrusted, so every way a cursor can be wrong ends in the same
    refusal: not base64, not UTF-8, not JSON, JSON of the wrong shape, an id that is not a UUID.
    """
    try:
        padded = value + "=" * (-len(value) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode()))
    # A bad base64 string, text that is not UTF-8 and a JSON syntax error are all ValueErrors. A
    # cursor nested thousands of levels deep is not: json.loads gives up on it with RecursionError.
    except (ValueError, RecursionError):
        raise _invalid("cursor", "Not a cursor from this API") from None
    if not isinstance(data, dict):
        raise _invalid("cursor", "Not a cursor from this API")
    kind = next((k for k in VERSION_KINDS if k == data.get("kind")), None)
    ident = data.get("id")
    if kind is None or not isinstance(ident, str):
        raise _invalid("cursor", "Not a cursor from this API")
    try:
        return VersionCursor(kind=kind, id=uuid.UUID(ident))
    except ValueError:
        raise _invalid("cursor", "Not a cursor from this API") from None


@router.get("/versions", response=VersionsOut | HeldVersionsOut, auth=VersionsAuth())
def versions(
    request: HttpRequest,
    kind: Annotated[Text, Field(max_length=MAX_KIND)] = "",
    cursor: Annotated[Text, Field(max_length=MAX_CURSOR)] = "",
    aggregate_type: AggregateType | None = None,
    limit: Annotated[int | None, Field(ge=1, le=PAGE_SIZE)] = None,
) -> VersionsOut | HeldVersionsOut:
    """Two callers, one path. The vendor portal (its signing) asks with `aggregate_type` what
    Core holds of its brand profiles, products or vendors. The commands caller (Core's signing)
    asks with `kind` for orders and stock. Each must use its own parameters only."""
    caller: InternalCaller = request.auth  # type: ignore[attr-defined]  # set by the auth class
    if caller.service == SERVICE_VENDOR_PORTAL:
        if kind:
            raise _invalid("kind", "Not used by the vendor portal's reconciliation")
        if aggregate_type is None:
            raise _invalid("aggregate_type", f"Use one of {', '.join(AGGREGATE_TYPES)}")
        return _held(aggregate_type, cursor, limit or HELD_PAGE_DEFAULT)
    if aggregate_type is not None or limit is not None:
        raise _invalid("aggregate_type", "Only the vendor portal's reconciliation uses this")
    page = versions_page(_kinds(kind), after=_decode(cursor) if cursor else None, limit=PAGE_SIZE)
    return VersionsOut(
        items=[VersionItem(kind=r.kind, id=r.id, version=r.version) for r in page.items],
        next_cursor=_encode(page.next_cursor) if page.next_cursor else None,
    )


def _held(aggregate: AggregateType, cursor: str, limit: int) -> HeldVersionsOut:
    page = held_versions(aggregate, after=_decode_held(cursor) if cursor else None, limit=limit)
    return HeldVersionsOut(
        items=[
            HeldVersionItem(aggregate_id=h.aggregate_id, version=h.version, state=h.state)
            for h in page.items
        ],
        next_cursor=_encode_held(page.next_cursor) if page.next_cursor else None,
    )


def _encode_held(cursor: HeldCursor) -> str:
    raw = json.dumps({"part": cursor.part, "id": str(cursor.id)}).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode_held(value: str) -> HeldCursor:
    """The cursor this API handed out, or a validation error, whatever is wrong with it."""
    try:
        padded = value + "=" * (-len(value) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode()))
    except (ValueError, RecursionError):
        raise _invalid("cursor", "Not a cursor from this API") from None
    part = data.get("part") if isinstance(data, dict) else None
    ident = data.get("id") if isinstance(data, dict) else None
    if isinstance(part, bool) or not isinstance(part, int) or not 0 <= part <= 1:
        raise _invalid("cursor", "Not a cursor from this API")
    try:
        return HeldCursor(part=part, id=uuid.UUID(str(ident)))
    except ValueError:
        raise _invalid("cursor", "Not a cursor from this API") from None


@router.post("/resend", response={202: ResendOut})
def resend(request: HttpRequest, body: ResendIn) -> Status[dict[str, Any]]:
    """Send these orders again. Each one's version goes up and a full event is written, so a
    second run is not harmless: like a refund it needs an `Idempotency-Key`, and a retry with the
    same key gets the first answer instead of raising the versions again.

    Admin only, like the refund. It reaches any order whoever owns it (there is no vendor_id to
    limit it by), so a vendor user must not be able to raise versions and queue snapshots; the
    nightly reconciliation acts as an admin (the id of a service account)."""
    actor = admin_only(command_actor(request))
    key = idempotency_key(request, required=True)

    def command() -> Answer:
        queued = orders_resend(body.ids)
        log_command("resend", actor, f"{queued} orders")
        return 202, ResendOut(queued=queued).model_dump(mode="json")

    status, answer = run_once(request, key, command)
    return Status(status, answer)
