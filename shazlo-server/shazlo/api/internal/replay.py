"""Remembering which requests were already accepted, so a captured request cannot be sent again.

Every signed request carries a nonce, a random value the sender makes up for each attempt and the
signature covers. The first time the door sees a nonce it writes it down; the second time it
refuses the request. A nonce only has to be remembered while its request could still pass the clock
check, which is twice the allowed skew (a request can be accepted skew seconds before its
timestamp and skew seconds after it).

The store is Redis with `SET key 1 NX EX ttl`: one atomic step that says "this is new" to exactly
one of any number of copies arriving at the same moment, and that cleans up after itself.
"""

from django.conf import settings

from shazlo.core.redis import state

# A little more than the window, so a nonce is never forgotten while a request could still pass.
_MARGIN_SECONDS = 5


def nonce_key(nonce: str) -> str:
    # The same prefix as the rate limits (RATE_LIMIT_KEY_PREFIX), so one setting keeps
    # deployments that share a Redis apart, and the tests that isolate rate limits isolate this.
    return f"{settings.RATE_LIMIT_KEY_PREFIX}:internal_nonce:{nonce}"


def remember_seconds() -> int:
    return 2 * settings.INTERNAL_HMAC_MAX_SKEW_SECONDS + _MARGIN_SECONDS


def claim(nonce: str) -> bool:
    """True if this nonce is new (and is now remembered), False if it was seen before.

    Lets `redis.RedisError` through: the caller must not guess when the store cannot answer.
    """
    return bool(state().set(nonce_key(nonce), 1, nx=True, ex=remember_seconds()))
