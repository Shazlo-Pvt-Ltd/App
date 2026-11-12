"""Signing for calls between Core and the vendor-admin service (docs/05-api-design.md 8.1).

The sender computes `HMAC_SHA256(secret, timestamp + "." + raw body)` and sends the lower-case
hex digest with the timestamp. The receiver recomputes it over the exact bytes it received and
compares in constant time, and refuses a timestamp too far from its own clock, so a captured
request cannot be replayed later. Pure functions (no Django, and the clock is passed in) so every
branch is tested with fixed inputs.
"""

import hashlib
import hmac
from enum import Enum

_MAX_TIMESTAMP_DIGITS = 12  # Unix seconds have 10 digits until the year 2286


class Verdict(Enum):
    OK = "ok"
    BAD_TIMESTAMP = "bad_timestamp"  # missing, or not a plain whole number of seconds
    STALE = "stale"  # too far from the receiver's clock, in either direction
    BAD_SIGNATURE = "bad_signature"


def sign(secret: str, timestamp: int, body: bytes) -> str:
    """The hex signature for a request sent at `timestamp` (Unix seconds) with this exact body."""
    message = str(timestamp).encode() + b"." + body
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def verify(
    secret: str,
    timestamp_header: str,
    signature_header: str,
    body: bytes,
    *,
    now: int,
    max_skew_seconds: int,
) -> Verdict:
    """Check a received request.

    The cheap checks come first, so a request that is too old is refused before anything is
    computed. The signature is compared last and in constant time.
    """
    if not secret:
        # Nothing was configured to sign with. Refuse, never accept: with an empty secret anyone
        # could compute a valid signature.
        return Verdict.BAD_SIGNATURE
    timestamp = _whole_seconds(timestamp_header)
    if timestamp is None:
        return Verdict.BAD_TIMESTAMP
    if abs(now - timestamp) > max_skew_seconds:
        return Verdict.STALE
    expected = sign(secret, timestamp, body)
    # compare_digest raises on non-ASCII text, and a header can hold anything.
    if not signature_header.isascii() or not hmac.compare_digest(expected, signature_header):
        return Verdict.BAD_SIGNATURE
    return Verdict.OK


def _whole_seconds(value: str) -> int | None:
    """A timestamp is plain ASCII digits: no sign, no spaces, no decimals, no other scripts."""
    if not value or len(value) > _MAX_TIMESTAMP_DIGITS:
        return None
    if not (value.isascii() and value.isdigit()):
        return None
    return int(value)
