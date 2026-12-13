"""POST /internal/v1/events: the vendor portal publishes approved content to Core.

The shapes, the signing and the answers are the vendor portal's publishing contract (its ADR 0003,
copied to contracts/), which Core adopted on 2026-11-25. The envelope is `{event_id, type, version,
occurred_at, producer, aggregate, payload}`; `version` is the aggregate's, monotonic per
aggregate. This route checks the envelope and hands it to `event_receive`, which owns every rule
about what an event means: duplicates, reused ids, stale versions, bad payloads.

Only the portal's publishing events are accepted here. Core's own events (order.placed and the
rest) flow the other way, so one arriving here is refused as an unknown type rather than being let
write order facts into Core.
"""

import uuid
from typing import Any, Literal

from django.http import HttpRequest
from ninja import Router, Schema
from pydantic import Field, field_validator

from shazlo.api.internal.auth import PublishingAuth
from shazlo.catalog.events import MAX_PAYLOAD_DEPTH, Status, event_receive
from shazlo.core.exceptions import ApplicationError
from shazlo.core.storable import INT4_MAX, Moment, check_json_shape
from shazlo.orders.inventory import variants_stocked_elsewhere

router = Router(tags=["events"], auth=PublishingAuth())


class Aggregate(Schema):
    type: Literal["brand_profile", "product", "vendor"]
    id: uuid.UUID


class EventEnvelope(Schema):
    event_id: uuid.UUID
    type: str  # only ever compared with the types Core knows; anything else is refused
    version: int = Field(ge=1)  # the aggregate's; the contract's bound, Core's upper one below
    occurred_at: Moment
    producer: Literal["vendor-api"]
    aggregate: Aggregate
    payload: dict[str, Any]

    @field_validator("version")
    @classmethod
    def _version_fits(cls, version: int) -> int:
        if version > INT4_MAX:
            raise ValueError(f"must be at most {INT4_MAX}")
        return version

    @field_validator("payload")
    @classmethod
    def _payload_can_be_stored(cls, payload: dict[str, Any]) -> dict[str, Any]:
        """Looked at here, before anything walks the payload: the answer to a payload nested a
        hundred levels deep would otherwise be a 500 when it is copied, and a NaN would be
        changed into null without a word. A NUL character, a NaN or infinity and nesting deeper
        than 8 levels are therefore a 422 `validation_error` (the envelope is wrong); every other
        payload rule is `invalid_event`, from `event_receive`."""
        check_json_shape(payload, max_depth=MAX_PAYLOAD_DEPTH, name="payload")
        return payload


class EventAck(Schema):
    event_id: uuid.UUID
    status: Status


@router.post("/events", response=EventAck)
def receive_event(request: HttpRequest, envelope: EventEnvelope) -> EventAck:
    _check_idempotency_key(request, envelope.event_id)
    # Stock is in orders, above the catalog: the catalog is handed what it needs to see it.
    status = event_receive(
        envelope.model_dump(mode="json"), stocked_elsewhere=variants_stocked_elsewhere
    )
    return EventAck(event_id=envelope.event_id, status=status)


def _check_idempotency_key(request: HttpRequest, event_id: uuid.UUID) -> None:
    """The contract sends `Idempotency-Key` equal to the body's `event_id`. A different one is a
    broken sender: refused rather than guessed at."""
    sent = request.headers.get("Idempotency-Key", "").strip()
    try:
        matches = uuid.UUID(sent) == event_id
    except ValueError:
        matches = False
    if not matches:
        raise ApplicationError(
            "Invalid request",
            {
                "code": "validation_error",
                "fields": {"Idempotency-Key": "Must be the event_id of the body"},
            },
        )
