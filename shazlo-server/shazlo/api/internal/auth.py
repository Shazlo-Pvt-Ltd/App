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
from typing import NoReturn

import redis
from django.conf import settings
from django.core.exceptions import RequestDataTooBig
from django.http import HttpRequest
from ninja.errors import AuthenticationError

from shazlo.api.internal import replay
from shazlo.api.internal.idempotency import sent_key
from shazlo.core.exceptions import ApplicationError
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
    reason goes to the log instead.

    The order matters. The cheap checks and the signature come first. Only a request that has
    passed them claims its nonce, so forged calls cannot fill the store or use up a nonce the real
    sender is about to send. Only a request that has passed the nonce too is counted against the
    rate limit, so a captured request replayed over and over cannot use up the real sender's
    budget."""

    def __call__(self, request: HttpRequest) -> InternalCaller:
        reason = _refusal_reason(request)
        if reason is not None:
            _refuse(reason)
        if not _first_use(request.headers["X-Nonce"]):
            _refuse("replayed_nonce")
        hit(RATE, SERVICE_VENDOR)
        return InternalCaller(service=SERVICE_VENDOR)


def _refuse(reason: str) -> NoReturn:
    logger.warning("internal call refused: %s", reason)
    raise AuthenticationError


def _first_use(nonce: str) -> bool:
    """Whether this is the first time the nonce has been seen. If the store cannot say, the call
    is refused with 503: a request whose replay status is unknown is never accepted.

    The rate limiter does the opposite and lets requests through when Redis is down
    (shazlo.core.rate_limit), because there a Redis outage must not lock every user out of
    signing in, and the worst case is a few extra requests. Here the answer from Redis is the
    security decision itself: letting calls through would turn an outage, or anyone who can
    knock Redis over, into a way to replay captured requests. The sender retries on 503 with its
    usual backoff, so refusing costs delay, not lost commands.
    """
    try:
        return replay.claim(nonce)
    except redis.RedisError:
        logger.error("internal call refused: replay store unavailable", exc_info=True)
        raise ApplicationError("Service unavailable", {"code": "service_unavailable"}) from None


def _body(request: HttpRequest) -> bytes:
    """The raw body the signature covers. Django refuses to read more than
    DATA_UPLOAD_MAX_MEMORY_SIZE (2,621,440 bytes) and raises instead; left alone that was a 500
    (and a stack trace in DEBUG) for anyone who could reach the door, signed or not. It is
    answered `413 payload_too_large` with the contract's error body, before the signature is
    looked at but after X-Service is (a call with the wrong X-Service is a 401 whatever its
    size)."""
    try:
        return request.body
    except RequestDataTooBig:
        logger.warning("internal call refused: body too large")
        raise ApplicationError("Request body too large", {"code": "payload_too_large"}) from None


def _signed_request(request: HttpRequest) -> SignedRequest:
    """The request as a signature sees it. `X-Request-Id` is not in it: it is a trace id the
    sender may leave out (Core makes one), and nothing is decided by it."""
    return SignedRequest(
        method=request.method or "",
        path=request.path,
        query=request.META.get("QUERY_STRING", ""),
        body=_body(request),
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
