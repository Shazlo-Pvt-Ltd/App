"""How a business error code becomes an HTTP status on the internal API.

The services raise `ApplicationError` with a `code` and know nothing about HTTP. The public
Ninja API answers every one of them with 400, which is too blunt for a service calling a
service: it needs to tell "retry later" (429) from "this will never work" (409) from "no such
order" (404) without reading text. The table below is part of the contract (contracts/README.md).
"""

from http import HTTPStatus

UNMAPPED = HTTPStatus.UNPROCESSABLE_ENTITY

_STATUS_BY_CODE: dict[str, HTTPStatus] = {
    # The request is wrong.
    "validation_error": HTTPStatus.BAD_REQUEST,
    "invalid_event": HTTPStatus.BAD_REQUEST,
    "unknown_event_type": HTTPStatus.BAD_REQUEST,
    # Who is asking.
    "unauthenticated": HTTPStatus.UNAUTHORIZED,
    "forbidden": HTTPStatus.FORBIDDEN,
    # Missing, or not that vendor's: the same answer for both.
    "not_found": HTTPStatus.NOT_FOUND,
    # The request is fine but the state of things forbids it.
    "invalid_transition": HTTPStatus.CONFLICT,
    "payment_pending": HTTPStatus.CONFLICT,
    "already_decided": HTTPStatus.CONFLICT,
    "vendor_not_approved": HTTPStatus.CONFLICT,
    "not_delivered": HTTPStatus.CONFLICT,
    "amount_mismatch": HTTPStatus.CONFLICT,
    "online_payment": HTTPStatus.CONFLICT,
    "invalid_payment_state": HTTPStatus.CONFLICT,
    "nothing_to_refund": HTTPStatus.CONFLICT,
    "refund_too_large": HTTPStatus.CONFLICT,
    "refund_not_pending": HTTPStatus.CONFLICT,
    "stale_version": HTTPStatus.CONFLICT,
    "below_reserved": HTTPStatus.CONFLICT,
    "conflict": HTTPStatus.CONFLICT,
    "idempotency_key_reused": HTTPStatus.CONFLICT,
    "request_in_progress": HTTPStatus.CONFLICT,
    # Slow down.
    "rate_limited": HTTPStatus.TOO_MANY_REQUESTS,
}


def status_for(code: str) -> int:
    """The HTTP status for a business error code. A code nobody mapped is 422, which tells the
    caller "I understood the request but cannot do it" without claiming a state conflict."""
    return int(_STATUS_BY_CODE.get(code, UNMAPPED))
