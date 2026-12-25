"""Modal embedding service client (httpx, timeouts, errors sorted into "retry" and "give up").

Turns a product photo into the 512 numbers the feed compares (CLIP). With USE_MODAL off (local
development and tests) it returns a deterministic stand-in instead, so nothing needs a network.
The stand-in carries its own model version (see `current_model_version`), so a vector that came
from it is never mistaken for a real one and can be replaced once the real service is on.

The service is ours: embedder/service.py, deployed on Modal. Its contract:

* `POST MODAL_EMBED_URL?image_url=<url>`: the URL goes in the query string, not in a body.
  MODAL_TOKEN is sent as a bearer token; it is a Modal proxy token, `<token id>.<token secret>`,
  and Modal answers 401 to a call without a valid one.
* Success: HTTP 200 and `{"embedding": [512 numbers]}`, already unit length, identical for the
  same photo every time.
* Failure: 422 for a file that is not a photo, 502 for a photo it could not fetch. A cold start
  makes the first call after a quiet period slow (20 seconds seen).

The service it replaces (the same model, on a personal account, with no key) answered a failure
with HTTP 200 and `[{"error": "<reason>"}, <code>]`: "cannot identify image file", or why the
photo could not be downloaded. That form is still understood, so either can be configured.

Only `_call_modal` and its helpers know any of this.

Whose fault a failure is decides what happens next. Only a request the service refuses (400, 414,
422) or a photo it reports is not an image is the photo's fault: retrying cannot help, so the
product is held for a day at once. Everything else (no answer, an error status, a redirect, an
answer that breaks the contract above) is the service's fault and is retried, so a misconfigured
or broken service does not keep the whole catalog out of the feed.
"""

import hashlib
import json
import math
from typing import Any

import httpx
from django.conf import settings

EMBEDDING_DIMENSIONS = 512
MODEL_VERSION = "clip-v1"  # what real vectors are labelled with
STAND_IN_VERSION = "stand-in"  # what the local stand-in's vectors are labelled with
TIMEOUT_SECONDS = 60.0  # a cold start took 10 s; leave room for a slow photo host as well
# The only error statuses that are about this request (its photo URL is the whole request), so
# sending it again cannot help. Every other error status is about the service.
REQUEST_PROBLEMS = frozenset({400, 414, 422})
# A real answer (512 numbers as JSON) is about 12 KB. Anything much bigger is not one, and is not
# read into memory. Compressed answers are refused: a small one can unpack into gigabytes.
MAX_ANSWER_BYTES = 64 * 1024
FLOAT4_MAX = 3.4028234663852886e38  # pgvector stores 4-byte floats; anything larger is refused
UNIT_TOLERANCE = 1e-2  # the service sends unit-length vectors; the feed's averages rely on it


class EmbeddingUnavailable(Exception):
    """The service could not be reached, is overloaded or misconfigured, could not fetch the photo,
    or sent an answer that breaks its contract. Not the photo's fault: retry later."""


class EmbeddingRejected(Exception):
    """The service will never embed this photo (not an image, a request it refuses). Do not
    retry."""


def current_model_version() -> str:
    """The label a vector made right now gets. Vectors with any other label are due a redo."""
    return MODEL_VERSION if settings.USE_MODAL else STAND_IN_VERSION


def embed_image(image_url: str) -> list[float]:
    if not settings.USE_MODAL:
        return _fake_embedding(image_url)
    return _call_modal(image_url)


def _fake_embedding(image_url: str) -> list[float]:
    """The same URL always gives the same unit-length vector; different URLs give different ones."""
    raw: list[float] = []
    counter = 0
    while len(raw) < EMBEDDING_DIMENSIONS:
        digest = hashlib.sha256(f"{image_url}:{counter}".encode()).digest()
        raw.extend(b / 255 - 0.5 for b in digest)
        counter += 1
    raw = raw[:EMBEDDING_DIMENSIONS]
    length = math.sqrt(sum(x * x for x in raw))
    return [x / length for x in raw]


def _call_modal(image_url: str) -> list[float]:
    headers = {"Accept-Encoding": "identity"}
    if settings.MODAL_TOKEN:
        headers["Authorization"] = f"Bearer {settings.MODAL_TOKEN}"
    try:
        with httpx.stream(
            "POST",
            settings.MODAL_EMBED_URL,
            params={"image_url": image_url},
            headers=headers,
            timeout=TIMEOUT_SECONDS,
        ) as response:
            if response.status_code in REQUEST_PROBLEMS:
                raise EmbeddingRejected(f"embedding service answered {response.status_code}")
            if response.status_code != 200:
                # Overload, a server error, a redirect, or a status about the service and not the
                # photo: 401/403 (it wants a key), 404/405 (MODAL_EMBED_URL is wrong, or the app
                # is stopped), 408 (it timed out). Each can pass, so it is retried.
                raise EmbeddingUnavailable(f"embedding service answered {response.status_code}")
            body = _read_capped(response)
    except httpx.LocalProtocolError as error:
        # We could not even send the request: a header value it refuses. Its message (and so the
        # chained exception in a logged traceback) quotes the header, token included, so neither
        # is kept. catalog.E005 stops such a token at start-up.
        refused = f"request refused before sending ({type(error).__name__})"
        raise EmbeddingUnavailable(refused) from None
    except httpx.HTTPError as error:  # timeouts, connection failures, a broken stream
        raise EmbeddingUnavailable(f"{type(error).__name__}: {error}") from error
    except (httpx.InvalidURL, UnicodeError) as error:
        # A malformed MODAL_EMBED_URL or a token with characters a header cannot carry: the
        # service's configuration, not the photo, so retried like an outage (catalog.E004 and
        # E005 stop both at start-up). The token is not quoted.
        malformed = f"service address or token is malformed ({type(error).__name__})"
        raise EmbeddingUnavailable(malformed) from None
    try:
        answer = json.loads(body)
    except (ValueError, RecursionError) as error:  # not JSON, or nested too deep to parse
        raise EmbeddingUnavailable("embedding service sent an unreadable answer") from error
    reason = _error_reason(answer)
    if reason is not None:
        _raise_for_reported_error(reason)
    return vector_from(answer)


def _read_capped(response: httpx.Response) -> bytes:
    """The answer's bytes as sent, refusing compressed answers and anything over the size cap."""
    encoding = response.headers.get("content-encoding", "identity").strip().lower()
    if encoding not in ("", "identity"):
        raise EmbeddingUnavailable(f"embedding service sent a {encoding!r}-encoded answer")
    body = bytearray()
    # With no Content-Encoding (checked above) httpx's decoder passes the bytes through as sent.
    for chunk in response.iter_bytes():
        body += chunk
        if len(body) > MAX_ANSWER_BYTES:
            raise EmbeddingUnavailable(f"embedding service sent over {MAX_ANSWER_BYTES} bytes")
    return bytes(body)


def _error_reason(body: Any) -> str | None:
    """The reason in an answer that reports a failure, or None if the answer reports none."""
    if isinstance(body, list) and body:
        body = body[0]
    if isinstance(body, dict) and "error" in body:
        return str(body["error"])[:200]
    return None


def _raise_for_reported_error(reason: str) -> None:
    """Sort a failure the service reported into "never works" and "may work later".

    The service gives only text. A file that is not an image will never be one, so that is the
    one reason we are sure about; anything else (the photo host was down, a timeout while
    fetching) may pass, and the retry limit and the sweep's hold keep us from trying forever.
    """
    if "cannot identify image" in reason.lower():
        raise EmbeddingRejected(f"not an image: {reason}")
    raise EmbeddingUnavailable(f"embedding service reported: {reason}")


def vector_from(body: Any) -> list[float]:
    """The vector in a success answer, checked against the contract and scaled to length 1.
    (The legacy import checks the old backend's vectors with it too: the same service made them.)

    The feed averages vectors and compares directions, so one vector of the wrong length would
    pull every comparison its way; one pgvector cannot store would fail on every try.
    """
    raw = body.get("embedding") if isinstance(body, dict) else None
    if not isinstance(raw, list) or len(raw) != EMBEDDING_DIMENSIONS:
        raise EmbeddingUnavailable(f"embedding service did not send {EMBEDDING_DIMENSIONS} numbers")
    if not all(type(x) in (int, float) for x in raw):  # not str, not bool, not null
        raise EmbeddingUnavailable("embedding service sent something that is not a number")
    try:
        vector = [float(x) for x in raw]
    except OverflowError as error:  # an integer with hundreds of digits
        raise EmbeddingUnavailable("embedding service sent a number too large to use") from error
    if not all(math.isfinite(x) and abs(x) <= FLOAT4_MAX for x in vector):
        raise EmbeddingUnavailable("embedding service sent a number that cannot be stored")
    length = math.sqrt(math.fsum(x * x for x in vector))
    if not math.isfinite(length) or abs(length - 1.0) > UNIT_TOLERANCE:
        raise EmbeddingUnavailable(f"embedding service sent a vector of length {length:.6g}, not 1")
    return [x / length for x in vector]
