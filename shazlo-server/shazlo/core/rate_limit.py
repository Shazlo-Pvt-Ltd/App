"""Rate limits: count events per subject (an IP, an account) in a time window, in Redis.

Fixed windows: the first event starts a window, and once `limit` events have happened the
next ones are refused until the window ends. A burst straddling two windows can reach twice
the limit, which is fine for slowing down guessing and abuse.

If Redis is unavailable the limiter lets requests through and logs an error: a Redis outage
must not lock everyone out of signing in. Alert on that log line.
"""

import ipaddress
import logging
from dataclasses import dataclass
from typing import cast

import redis
from django.conf import settings
from django.http import HttpRequest

from shazlo.core.exceptions import ApplicationError
from shazlo.core.redis import state

logger = logging.getLogger(__name__)

# The value of CLIENT_IP_HEADER that means "use the connection address".
CONNECTION_ADDRESS = "REMOTE_ADDR"


@dataclass(frozen=True)
class Rule:
    name: str
    limit: int
    window_seconds: int


class RateLimited(ApplicationError):
    def __init__(self, retry_after: int) -> None:
        super().__init__(
            "Too many requests. Try again later.",
            {"code": "rate_limited", "retry_after": retry_after},
        )


def _key(rule: Rule, subject: str) -> str:
    return f"{settings.RATE_LIMIT_KEY_PREFIX}:{rule.name}:{subject}"


def _count_event(rule: Rule, subject: str) -> tuple[int, int]:
    """Add one event. Returns how many events the window now holds and how many seconds
    until it ends. One atomic step, so concurrent requests cannot both squeeze in."""
    key = _key(rule, subject)
    pipe = state().pipeline()  # a transaction: runs as one unit
    pipe.incr(key)
    pipe.expire(key, rule.window_seconds, nx=True)  # only the first event starts the window
    pipe.ttl(key)
    count, _, ttl = pipe.execute()
    return int(count), max(int(ttl), 1)


def hit(rule: Rule, subject: str) -> None:
    """Count one event and refuse it if the limit is already used up."""
    if not settings.RATE_LIMITS_ENABLED:
        return
    try:
        count, ttl = _count_event(rule, subject)
    except redis.RedisError:
        logger.error("rate limit store unavailable, letting the request through", exc_info=True)
        return
    if count > rule.limit:
        raise RateLimited(ttl)


def check(rule: Rule, subject: str) -> None:
    """Refuse if the limit is used up, without counting anything. Paired with `record`,
    for limits that count only failures."""
    if not settings.RATE_LIMITS_ENABLED:
        return
    key = _key(rule, subject)
    try:
        client = state()
        used = cast("bytes | None", client.get(key))  # a synchronous client, never awaitable
        if used is not None and int(used) >= rule.limit:
            raise RateLimited(max(cast(int, client.ttl(key)), 1))
    except redis.RedisError:
        logger.error("rate limit store unavailable, letting the request through", exc_info=True)


def record(rule: Rule, subject: str) -> None:
    """Count one event without refusing it."""
    if not settings.RATE_LIMITS_ENABLED:
        return
    try:
        _count_event(rule, subject)
    except redis.RedisError:
        logger.error("rate limit store unavailable, event not counted", exc_info=True)


def clear(rule: Rule, subject: str) -> None:
    """Forget the events for this subject (for example after a successful login)."""
    if not settings.RATE_LIMITS_ENABLED:
        return
    try:
        state().delete(_key(rule, subject))
    except redis.RedisError:
        logger.error("rate limit store unavailable, counter not cleared", exc_info=True)


def client_ip(request: HttpRequest) -> str:
    """Who is calling, as a rate limit subject.

    Uses the header named by CLIENT_IP_HEADER when it holds a valid single IP, otherwise the
    connection address (always, when CLIENT_IP_HEADER is empty or REMOTE_ADDR). IPv6 callers
    are grouped by their /64, because one person usually controls a whole /64 and could
    otherwise pick a fresh address for every request.
    """
    header = settings.CLIENT_IP_HEADER
    # "REMOTE_ADDR" means "use the connection address". It is handled here on purpose: treated
    # as a header name it would read an incoming "Remote-Addr" header, which a caller can send.
    use_header = bool(header) and header.upper() != CONNECTION_ADDRESS
    candidates = [
        request.headers.get(header, "") if use_header else "",
        request.META.get("REMOTE_ADDR", ""),
    ]
    for candidate in candidates:
        try:
            address = ipaddress.ip_address(candidate.strip())
        except ValueError:
            continue
        if address.version == 6:
            return str(ipaddress.ip_network(f"{address}/64", strict=False))
        return str(address)
    return "unknown"
