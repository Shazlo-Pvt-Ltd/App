"""Pure: when an outbox event is sent again, and what the vendor-admin service's answer means.

An event is sent at once, then again after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours
(docs/architecture.md, "Events"), so about 15 hours after the first try it has failed for good.
A failed event is kept, and an admin can send it again once the cause is fixed.

No Django and no clock: the time is passed in.
"""

from datetime import datetime, timedelta
from enum import Enum

RETRY_DELAYS = (
    timedelta(minutes=1),
    timedelta(minutes=5),
    timedelta(minutes=30),
    timedelta(hours=2),
    timedelta(hours=12),
)
MAX_ATTEMPTS = len(RETRY_DELAYS) + 1

# The receiver's answers for an event it has handled (docs/05-api-design.md 8.5): a repeat and an
# older version are successes too, since the receiver already holds what the event says.
HANDLED = frozenset({"accepted", "duplicate", "stale"})
# Refusals of the event itself (a bad request, a reused event id with another body, too large,
# breaks the contract). The same event can only get the same answer again. Every other status is
# about the service or its setup (a wrong secret or clock, a wrong address, overload, an outage)
# and can pass without the event changing, so it is tried again.
REFUSALS = frozenset({400, 409, 413, 422})


class Outcome(Enum):
    DELIVERED = "delivered"
    RETRY = "retry"
    REFUSED = "refused"


def outcome(status_code: int | None, body: object) -> Outcome:
    """What one answer means. `status_code` is None when there was no answer (a timeout, no
    connection). `body` is the answer's JSON, or None when it had none or could not be read."""
    if status_code is None:
        return Outcome.RETRY
    if status_code in REFUSALS:
        return Outcome.REFUSED
    if 200 <= status_code < 300 and isinstance(body, dict) and body.get("status") in HANDLED:
        return Outcome.DELIVERED
    # A success status without the receiver's answer is probably not the receiver (a proxy, a
    # wrong address): nothing says the event was stored.
    return Outcome.RETRY


def next_attempt_at(attempts: int, now: datetime) -> datetime | None:
    """When to send again after `attempts` tries that did not deliver; None once it has failed for
    good."""
    if attempts < 1:
        raise ValueError("no try has been made yet")
    if attempts > len(RETRY_DELAYS):
        return None
    return now + RETRY_DELAYS[attempts - 1]
