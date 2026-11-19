"""Reconciliation with the vendor-admin service (docs/architecture.md section 7.6).

Events can be lost, and a missed one leaves the two services disagreeing without either knowing.
So each night the vendor-admin service asks for Core's version of every order and stock row
(`GET /versions`), compares them with its own, and asks Core to send the orders it is behind on
(`POST /resend`).
"""

import base64
import binascii
import json
import uuid
from typing import Any

from django.http import HttpRequest
from ninja import Router, Status

from shazlo.api.internal.actors import command_actor, log_command
from shazlo.api.internal.idempotency import Answer, idempotency_key, run_once
from shazlo.api.internal.schemas import ResendIn, ResendOut, VersionItem, VersionsOut
from shazlo.core.exceptions import ApplicationError
from shazlo.orders.resend import orders_resend
from shazlo.orders.selectors import VERSION_KINDS, VersionCursor, versions_page

router = Router(tags=["reconciliation"])

PAGE_SIZE = 500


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
    """The cursor this API handed out, or a validation error: callers must treat it as opaque."""
    try:
        padded = value + "=" * (-len(value) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode()))
        ident = uuid.UUID(data["id"])
        kind = next(k for k in VERSION_KINDS if k == data["kind"])
    except (binascii.Error, ValueError, KeyError, TypeError, StopIteration):
        raise _invalid("cursor", "Not a cursor from this API") from None
    return VersionCursor(kind=kind, id=ident)


@router.get("/versions", response=VersionsOut)
def versions(request: HttpRequest, kind: str = "", cursor: str = "") -> VersionsOut:
    page = versions_page(_kinds(kind), after=_decode(cursor) if cursor else None, limit=PAGE_SIZE)
    return VersionsOut(
        items=[VersionItem(kind=r.kind, id=r.id, version=r.version) for r in page.items],
        next_cursor=_encode(page.next_cursor) if page.next_cursor else None,
    )


@router.post("/resend", response={202: ResendOut})
def resend(request: HttpRequest, body: ResendIn) -> Status[dict[str, Any]]:
    """Send these orders again. Each one's version goes up and a full event is written, so a
    second run is not harmless: like a refund it needs an actor and an `Idempotency-Key`, and a
    retry with the same key gets the first answer instead of raising the versions again."""
    actor = command_actor(request)
    key = idempotency_key(request, required=True)

    def command() -> Answer:
        queued = orders_resend(body.ids)
        log_command("resend", actor, f"{queued} orders")
        return 202, ResendOut(queued=queued).model_dump(mode="json")

    status, answer = run_once(request, key, command)
    return Status(status, answer)
