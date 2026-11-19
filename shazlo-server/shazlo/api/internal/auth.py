"""Who may call the internal API: the vendor-admin service, and only with a valid signature.

Every request carries X-Service, X-Timestamp, X-Nonce and X-Signature (docs/05-api-design.md 8.1).
The signature covers the method, path, query, body, sender, actor and idempotency key as well, so
a captured request is good for that one request and nothing else. This check is the only door: the
routes behind it never see a user token and never trust anything the caller says about itself
beyond what the signature covers.
"""

import logging
import time
from dataclasses import dataclass

from django.conf import settings
from django.http import HttpRequest
from ninja.errors import AuthenticationError

from shazlo.api.internal.idempotency import sent_key
from shazlo.core.rate_limit import Rule, hit
from shazlo.core.signing import SignedRequest, Verdict, verify

logger = logging.getLogger(__name__)

__all__ = ["RATE", "SERVICE_VENDOR", "AuthenticationError", "InternalAuth", "InternalCaller"]

SERVICE_VENDOR = "vendor"
# 600 a minute per direction (docs/05-api-design.md section 9).
RATE = Rule("internal_inbound", limit=600, window_seconds=60)


@dataclass(frozen=True)
class InternalCaller:
    service: str


class InternalAuth:
    """Ninja calls this before every route. Raising AuthenticationError answers 401 with one
    fixed body whatever the reason, so a caller learns nothing about which check failed; the
    reason goes to the log instead."""

    def __call__(self, request: HttpRequest) -> InternalCaller:
        reason = _refusal_reason(request)
        if reason is not None:
            logger.warning("internal call refused: %s", reason)
            raise AuthenticationError
        # Counted only now. Counting before the signature is checked would let anyone who can
        # reach this door use up the real sender's budget with forged calls.
        hit(RATE, SERVICE_VENDOR)
        return InternalCaller(service=SERVICE_VENDOR)


def _signed_request(request: HttpRequest) -> SignedRequest:
    """The request as a signature sees it. `X-Request-Id` is not in it: it is a trace id the
    sender may leave out (Core makes one), and nothing is decided by it."""
    return SignedRequest(
        method=request.method or "",
        path=request.path,
        query=request.META.get("QUERY_STRING", ""),
        body=request.body,
        service=request.headers.get("X-Service", ""),
        actor=request.headers.get("X-Actor", ""),
        idempotency_key=sent_key(request),
        nonce=request.headers.get("X-Nonce", ""),
    )


def _refusal_reason(request: HttpRequest) -> str | None:
    """None if the request is acceptable, otherwise a short reason for the log."""
    if request.headers.get("X-Service", "") != SERVICE_VENDOR:
        return "wrong_service"
    verdict = verify(
        settings.INTERNAL_HMAC_SECRET_INBOUND,
        request.headers.get("X-Timestamp", ""),
        request.headers.get("X-Signature", ""),
        _signed_request(request),
        now=int(time.time()),
        max_skew_seconds=settings.INTERNAL_HMAC_MAX_SKEW_SECONDS,
        previous_secret=settings.INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS,
    )
    if verdict is Verdict.OK_RETIRING:
        # Not a refusal: a reminder that the sender has not moved to the new secret yet.
        logger.info("internal call signed with the previous secret")
    accepted = verdict in (Verdict.OK, Verdict.OK_RETIRING)
    return None if accepted else verdict.value
