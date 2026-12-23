"""Signing for the vendor portal's publishing events (contracts/README.md, "Signing").

The vendor portal signs each event it sends to `POST /internal/v1/events` (and its reconciliation
call) with HMAC-SHA256 over `"{timestamp}.{raw body}"`, using the secret named by its key id, and
sends `v1=` and the lower-case hex digest. Two keys may be active during a rotation.

A replayed request is harmless within the time window because every event carries an `event_id`
the receiver stores (a repeat is a `duplicate`), so this scheme has no nonce. Core's own commands
use the stronger scheme in `shazlo.core.signing`, which covers the method, path and actor too.

Pure functions (no Django, no I/O, and the clock is passed in). The worked example in the vendor
portal's contract is a test here, so both sides are checked against the same numbers.
"""

import hashlib
import hmac
import re
from collections.abc import Mapping
from enum import Enum

PREFIX = "v1="
KEY_ID_PATTERN = r"[A-Za-z0-9_-]{1,32}"
_KEY_ID = re.compile(KEY_ID_PATTERN)
_SIGNATURE = re.compile(r"v1=[0-9a-f]{64}")
_MAX_TIMESTAMP_DIGITS = 12  # Unix seconds have 10 digits until the year 2286


class PublishingVerdict(Enum):
    OK = "ok"
    UNKNOWN_KEY = "unknown_key"  # missing, malformed, or not one of the active keys
    BAD_TIMESTAMP = "bad_timestamp"  # missing, or not a plain whole number of seconds
    STALE = "stale_timestamp"  # too far from the receiver's clock, in either direction
    BAD_SIGNATURE = "bad_signature"


def publishing_signature(secret: str, timestamp: int, body: bytes) -> str:
    """The header value for this body: `v1=` and the hex HMAC-SHA256 of `"{timestamp}.{body}"`."""
    signed = f"{timestamp}.".encode() + body
    return PREFIX + hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()


def verify_publishing(
    keys: Mapping[str, str],
    key_id: str,
    timestamp: str,
    signature: str,
    body: bytes,
    *,
    now: int,
    max_skew_seconds: int,
) -> PublishingVerdict:
    """Whether the request was signed by a holder of an active key, recently.

    The signature is compared in constant time, over the body exactly as received.
    """
    secret = keys.get(key_id) if _KEY_ID.fullmatch(key_id) else None
    if not secret:
        return PublishingVerdict.UNKNOWN_KEY
    if not (timestamp.isascii() and timestamp.isdigit()) or len(timestamp) > _MAX_TIMESTAMP_DIGITS:
        return PublishingVerdict.BAD_TIMESTAMP
    signed_at = int(timestamp)
    if abs(now - signed_at) > max_skew_seconds:
        return PublishingVerdict.STALE
    if not _SIGNATURE.fullmatch(signature):
        return PublishingVerdict.BAD_SIGNATURE
    expected = publishing_signature(secret, signed_at, body)
    if not hmac.compare_digest(expected, signature):
        return PublishingVerdict.BAD_SIGNATURE
    return PublishingVerdict.OK
