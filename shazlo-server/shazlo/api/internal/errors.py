"""How a business error code becomes an HTTP status on the internal API.

The services raise `ApplicationError` with a `code` and know nothing about HTTP. The public
Ninja API answers every one of them with 400, which is too blunt for a service calling a
service: it needs to tell "retry later" (429) from "this will never work" (409) from "no such
order" (404) without reading text.

The statuses are the ones in docs/05-api-design.md section 2 (its table of error codes). Codes
that table does not list are marked "not in the design doc". The table below is part of the
contract (contracts/README.md).
"""

from http import HTTPStatus

# A code nobody mapped keeps the status the public API already gives every business error.
UNMAPPED = HTTPStatus.BAD_REQUEST

_STATUS_BY_CODE: dict[str, HTTPStatus] = {
    # The request is wrong.
    "validation_error": HTTPStatus.UNPROCESSABLE_ENTITY,
    "invalid_event": HTTPStatus.UNPROCESSABLE_ENTITY,  # not in the design doc
    "unknown_event_type": HTTPStatus.UNPROCESSABLE_ENTITY,  # not in the design doc
    # Who is asking, and whether they may.
    "unauthenticated": HTTPStatus.UNAUTHORIZED,  # not in the design doc
    "forbidden": HTTPStatus.FORBIDDEN,  # not in the design doc
    "vendor_not_approved": HTTPStatus.FORBIDDEN,
    # Missing, or not that vendor's: the same answer for both.
    "not_found": HTTPStatus.NOT_FOUND,
    # The request is fine but the state of things forbids it.
    "invalid_transition": HTTPStatus.CONFLICT,
    "payment_pending": HTTPStatus.CONFLICT,
    "idempotency_conflict": HTTPStatus.CONFLICT,
    "stale_version": HTTPStatus.CONFLICT,  # the design doc calls it version_conflict
    "below_reserved": HTTPStatus.CONFLICT,  # the design doc calls it stock_below_reserved
    "already_decided": HTTPStatus.CONFLICT,  # not in the design doc
    "not_delivered": HTTPStatus.CONFLICT,  # not in the design doc
    "amount_mismatch": HTTPStatus.CONFLICT,  # not in the design doc
    "online_payment": HTTPStatus.CONFLICT,  # not in the design doc
    "invalid_payment_state": HTTPStatus.CONFLICT,  # not in the design doc
    "nothing_to_refund": HTTPStatus.CONFLICT,  # not in the design doc
    "refund_too_large": HTTPStatus.CONFLICT,  # not in the design doc
    "refund_not_pending": HTTPStatus.CONFLICT,  # not in the design doc
    "refund_sent_by_provider": HTTPStatus.CONFLICT,  # not in the design doc
    "refund_due": HTTPStatus.CONFLICT,  # not in the design doc
    "conflict": HTTPStatus.CONFLICT,  # not in the design doc
    # Slow down.
    "rate_limited": HTTPStatus.TOO_MANY_REQUESTS,
    # Core cannot tell whether a call is a replay, so it refuses to guess. Retry later.
    "service_unavailable": HTTPStatus.SERVICE_UNAVAILABLE,  # not in the design doc
    "payload_too_large": HTTPStatus.REQUEST_ENTITY_TOO_LARGE,  # not in the design doc
}


def status_for(code: str) -> int:
    """The HTTP status for a business error code. A code nobody mapped is 400, the status the
    public API gives every business error, so an omission here is visible but not misleading."""
    return int(_STATUS_BY_CODE.get(code, UNMAPPED))
