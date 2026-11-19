"""Signing for calls between Core and the vendor-admin service (docs/05-api-design.md 8.1).

A signature has to cover everything that gives a request its meaning. Covering only the body
would let a captured request be pointed at another order, another route or another actor. So the
sender signs one canonical string, `canonical_string`, made of the scheme name, the timestamp, the
method, the path, the query, a hash of the body, the sender, the acting user, the idempotency key
and a one-time nonce, with HMAC-SHA256, and sends the lower-case hex digest.

The receiver rebuilds the string from what it actually received and compares in constant time. It
also refuses a timestamp too far from its own clock and, in `shazlo.api.internal.replay`, a nonce it
has already seen, so a captured request cannot be sent a second time.

Pure functions (no Django, no I/O, and the clock is passed in) so every branch is tested with fixed
inputs. The worked example in docs/05-api-design.md 8.1 is a test here, so a second implementation
can check itself against it.
"""

import hashlib
import hmac
import re
from dataclasses import dataclass
from enum import Enum
from urllib.parse import parse_qsl, quote, urlencode

# Names the scheme inside the signed text, so a later scheme can never be confused with this one.
SCHEME = "shazlo-internal-v2"

_MAX_TIMESTAMP_DIGITS = 12  # Unix seconds have 10 digits until the year 2286
NONCE_PATTERN = r"[A-Za-z0-9_-]{16,64}"  # matched in full, and only ever ASCII
_NONCE = re.compile(NONCE_PATTERN)
_SEPARATOR = "\n"


class Verdict(Enum):
    OK = "ok"
    OK_RETIRING = "ok_retiring_secret"  # signed with the secret being retired (rotation)
    BAD_TIMESTAMP = "bad_timestamp"  # missing, or not a plain whole number of seconds
    STALE = "stale"  # too far from the receiver's clock, in either direction
    BAD_NONCE = "bad_nonce"  # missing, too short or too long, or not made of safe characters
    BAD_FIELD = "bad_field"  # a value that holds a line break cannot be told from a boundary
    BAD_SIGNATURE = "bad_signature"


@dataclass(frozen=True)
class SignedRequest:
    """What a signature covers, as the receiver found it in the request.

    `path` is the path after the server has decoded it (Django's `request.path`) and `query` the
    raw query string. `actor` and `idempotency_key` are empty when the header is absent.
    """

    method: str
    path: str
    query: str
    body: bytes
    service: str
    actor: str
    idempotency_key: str
    nonce: str


def canonical_path(path: str) -> str:
    """The path percent-encoded again. A decoded line break in a path would otherwise be a field
    boundary of its own."""
    return quote(path, safe="/")


def canonical_query(query: str) -> str:
    """The query with its pairs ordered by name, so the order it was written in does not matter.

    Blank values are kept (`?a=` and `?a` are the same pair, as they are to Django). Pairs that
    share a name keep their order, because for them the order is part of the meaning (the last
    one wins when a route reads a single value)."""
    pairs = parse_qsl(query, keep_blank_values=True)
    return urlencode(sorted(pairs, key=lambda pair: pair[0]))


def canonical_string(timestamp: int, request: SignedRequest) -> str:
    """The exact text that is signed: ten fields, in this order, joined by line breaks.

    Raises ValueError for a value that holds a line break: the fields could then be shifted
    against each other, and two different requests would share one string.
    """
    if _has_line_break(request):
        raise ValueError("a signed field cannot contain a line break")
    fields = [
        SCHEME,
        str(timestamp),
        request.method.upper(),
        canonical_path(request.path),
        canonical_query(request.query),
        hashlib.sha256(request.body).hexdigest(),
        request.service,
        request.actor,
        request.idempotency_key,
        request.nonce,
    ]
    return _SEPARATOR.join(fields)


def sign(secret: str, timestamp: int, request: SignedRequest) -> str:
    """The hex signature for this request, sent at `timestamp` (Unix seconds)."""
    return _digest(secret, canonical_string(timestamp, request))


def verify(
    secret: str,
    timestamp_header: str,
    signature_header: str,
    request: SignedRequest,
    *,
    now: int,
    max_skew_seconds: int,
    previous_secret: str = "",
) -> Verdict:
    """Check a received request.

    The cheap checks come first, so a request that is too old, or has no usable nonce, is refused
    before anything is computed. The signature is compared last and in constant time.

    `previous_secret` is the secret being retired during a rotation: a signature made with it is
    accepted too (docs/05-api-design.md 8.1). Empty means there is none, and an empty secret is
    never a way in.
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
    if not _NONCE.fullmatch(request.nonce):
        return Verdict.BAD_NONCE
    if _has_line_break(request):
        return Verdict.BAD_FIELD
    # compare_digest raises on non-ASCII text, and a header can hold anything.
    if not signature_header.isascii():
        return Verdict.BAD_SIGNATURE
    message = canonical_string(timestamp, request)
    current = hmac.compare_digest(_digest(secret, message), signature_header)
    # Both comparisons always run, so how long this takes does not say which secret matched. The
    # `and` only tests whether a previous secret exists, which is configuration, not input.
    previous = bool(previous_secret) and hmac.compare_digest(
        _digest(previous_secret, message), signature_header
    )
    if current:
        return Verdict.OK
    return Verdict.OK_RETIRING if previous else Verdict.BAD_SIGNATURE


def _digest(secret: str, message: str) -> str:
    return hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()


def _has_line_break(request: SignedRequest) -> bool:
    # The path and the query are encoded by canonical_string and the body is hashed; these are
    # the values that go in as they are.
    values = (
        request.method,
        request.service,
        request.actor,
        request.idempotency_key,
        request.nonce,
    )
    return any(_SEPARATOR in value for value in values)


def _whole_seconds(value: str) -> int | None:
    """A timestamp is plain ASCII digits: no sign, no spaces, no decimals, no other scripts."""
    if not value or len(value) > _MAX_TIMESTAMP_DIGITS:
        return None
    if not (value.isascii() and value.isdigit()):
        return None
    return int(value)
