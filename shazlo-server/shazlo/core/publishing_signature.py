"""Signing for the vendor portal's publishing events (contracts/publishing, "Transport and
signing").

The vendor portal signs each event it sends to `POST /internal/v1/events` (and its reconciliation
call, `GET /internal/v1/versions`) with HMAC-SHA256 over the method, path, query and raw body,
using the secret named by its key id, and sends `v2=` and the lower-case hex digest. Two keys may
be active during a rotation.

Its first scheme, `v1=`, covered only the timestamp and body, so a captured call was good for any
path and query. The contract lets a receiver accept it while senders migrate; Core had no senders
yet when the portal moved to `v2=`, so it never accepts it.

A replayed request is harmless within the time window because every event carries an `event_id`
the receiver stores (a repeat is a `duplicate`), so this scheme has no nonce. Core's own commands
use the stronger scheme in `shazlo.core.signing`, which covers the actor and a nonce too.

Pure functions (no Django, no I/O, and the clock is passed in). The worked examples in the vendor
portal's contract are tests here, so both sides are checked against the same numbers.
"""

import hashlib
import hmac
import re
from collections.abc import Mapping
from dataclasses import dataclass
from enum import Enum

VERSION = "v2"  # starts the signed text too, so no other scheme's text can pass for this one
KEY_ID_PATTERN = r"[A-Za-z0-9_-]{1,32}"
_KEY_ID = re.compile(KEY_ID_PATTERN)
_SIGNATURE = re.compile(rf"{VERSION}=[0-9a-f]{{64}}")
_MAX_TIMESTAMP_DIGITS = 12  # Unix seconds have 10 digits until the year 2286


class PublishingVerdict(Enum):
    OK = "ok"
    UNKNOWN_KEY = "unknown_key"  # missing, malformed, or not one of the active keys
    BAD_TIMESTAMP = "bad_timestamp"  # missing, or not a plain whole number of seconds
    STALE = "stale_timestamp"  # too far from the receiver's clock, in either direction
    BAD_SIGNATURE = "bad_signature"


@dataclass(frozen=True)
class PublishedRequest:
    """What a signature covers. `path` (percent-encoded) and `query` are as on the request line."""

    method: str
    path: str
    query: str
    body: bytes


def _target(request: PublishedRequest) -> str:
    """`path?query` as it is signed: the parameters ordered by name, otherwise untouched. The sort
    is stable, so parameters that share a name keep the order they were sent in."""
    if not request.query:
        return request.path
    pieces = sorted(request.query.split("&"), key=lambda piece: piece.partition("=")[0])
    return f"{request.path}?{'&'.join(pieces)}"


def publishing_signature(secret: str, timestamp: int, request: PublishedRequest) -> str:
    """The header value for this request: `v2=` and the hex HMAC-SHA256 of the version, timestamp,
    method, target and body, joined by line feeds.

    Raises ValueError for a line break in a field: the fields could then be shifted against each
    other, and two different requests would share one text."""
    fields = [VERSION, str(timestamp), request.method.upper(), _target(request)]
    if any("\n" in field for field in fields):
        raise ValueError("a signed field cannot contain a line break")
    signed = "\n".join(fields).encode() + b"\n" + request.body
    return f"{VERSION}=" + hmac.new(secret.encode(), signed, hashlib.sha256).hexdigest()


def verify_publishing(
    keys: Mapping[str, str],
    key_id: str,
    timestamp: str,
    signature: str,
    request: PublishedRequest,
    *,
    now: int,
    max_skew_seconds: int,
) -> PublishingVerdict:
    """Whether the request was signed by a holder of an active key, recently.

    The signature is compared in constant time, over the request exactly as received.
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
    try:
        expected = publishing_signature(secret, signed_at, request)
    except ValueError:  # nobody can have signed it
        return PublishingVerdict.BAD_SIGNATURE
    if not hmac.compare_digest(expected, signature):
        return PublishingVerdict.BAD_SIGNATURE
    return PublishingVerdict.OK
