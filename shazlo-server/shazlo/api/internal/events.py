"""POST /internal/v1/events: the vendor-admin service tells Core about products and vendors.

The envelope is `{event_id, type, version, occurred_at, producer, payload}` (contracts/events/
envelope.schema.json). This route only checks the envelope and hands it to `event_receive`, which
owns every rule about what an event means: duplicates, stale versions, bad payloads.

Only vendor-admin's events are accepted here. The others in the contract (order.placed and the
rest) flow the other way, so one arriving here is refused as an unknown type rather than being let
write order facts into Core.
"""

import uuid
from datetime import datetime
from typing import Any, Literal

from django.http import HttpRequest
from ninja import Router, Schema

from shazlo.catalog.events import Status, event_receive

router = Router(tags=["events"])

# The version of the event TYPE's shape. It only changes when a field is removed or changed, and
# Core must not guess at a shape it does not know.
KNOWN_ENVELOPE_VERSION = 1


class EventEnvelope(Schema):
    event_id: uuid.UUID
    type: str
    version: Literal[1]  # KNOWN_ENVELOPE_VERSION
    occurred_at: datetime
    producer: Literal["vendor"]
    payload: dict[str, Any]


class EventAck(Schema):
    status: Status


@router.post("/events", response=EventAck)
def receive_event(request: HttpRequest, envelope: EventEnvelope) -> EventAck:
    status = event_receive(envelope.model_dump(mode="json"))
    return EventAck(status=status)
