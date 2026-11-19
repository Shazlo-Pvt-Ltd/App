"""POST /internal/v1/events: the vendor-admin service tells Core about products and vendors.

The envelope is `{event_id, type, version, occurred_at, producer, payload}` (contracts/events/
envelope.schema.json). This route only checks the envelope and hands it to `event_receive`, which
owns every rule about what an event means: duplicates, stale versions, bad payloads.

Only vendor-admin's events are accepted here. The others in the contract (order.placed and the
rest) flow the other way, so one arriving here is refused as an unknown type rather than being let
write order facts into Core.
"""

import uuid
from typing import Any, Literal

from django.http import HttpRequest
from ninja import Router, Schema
from pydantic import field_validator

from shazlo.catalog.events import MAX_PAYLOAD_DEPTH, Status, event_receive
from shazlo.core.storable import Moment, check_json_shape
from shazlo.orders.inventory import variants_stocked_elsewhere

router = Router(tags=["events"])

# The version of the event TYPE's shape. It only changes when a field is removed or changed, and
# Core must not guess at a shape it does not know.
KNOWN_ENVELOPE_VERSION = 1


class EventEnvelope(Schema):
    event_id: uuid.UUID
    type: str  # only ever compared with the types Core knows; anything else is refused
    version: Literal[1]  # KNOWN_ENVELOPE_VERSION
    occurred_at: Moment
    producer: Literal["vendor"]
    payload: dict[str, Any]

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
    status: Status


@router.post("/events", response=EventAck)
def receive_event(request: HttpRequest, envelope: EventEnvelope) -> EventAck:
    # Stock is in orders, above the catalog: the catalog is handed what it needs to see it.
    status = event_receive(
        envelope.model_dump(mode="json"), stocked_elsewhere=variants_stocked_elsewhere
    )
    return EventAck(status=status)
