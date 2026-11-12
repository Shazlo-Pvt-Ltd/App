"""Modal embedding service client (httpx, timeouts, errors sorted into "retry" and "give up").

Turns a product photo into the 512 numbers the feed compares (CLIP). With USE_MODAL off (local
development and tests) it returns a deterministic stand-in instead, so nothing needs a network.
The stand-in carries its own model version (see `current_model_version`), so a vector that came
from it is never mistaken for a real one and can be replaced once the real service is on.

The service's contract, as recorded against the live endpoint on 2026-11-10:

* `POST MODAL_EMBED_URL?image_url=<url>`: the URL goes in the query string, not in a body.
  No key is needed today. If MODAL_TOKEN is set it is sent as a bearer token, ready for the day
  the service asks for one.
* Success: HTTP 200 and `{"embedding": [512 numbers]}`, already unit length, identical for the
  same photo every time.
* Failure: the service answers HTTP 200 and `[{"error": "<reason>"}, <code>]` (a list, not an
  error status). A photo that is not an image says "cannot identify image file"; a photo it
  could not download says why. A cold start makes the first call after a quiet period slow
  (10 seconds seen).

Only `_call_modal` and its helpers know any of this.
"""

import hashlib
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


class EmbeddingUnavailable(Exception):
    """The service could not be reached, is overloaded or could not fetch the photo. Retry later."""


class EmbeddingRejected(Exception):
    """The service will never embed this image (not an image, bad request). Do not retry."""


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
    headers = {"Authorization": f"Bearer {settings.MODAL_TOKEN}"} if settings.MODAL_TOKEN else {}
    try:
        response = httpx.post(
            settings.MODAL_EMBED_URL,
            params={"image_url": image_url},
            headers=headers,
            timeout=TIMEOUT_SECONDS,
        )
    except httpx.HTTPError as error:  # timeouts, connection failures
        raise EmbeddingUnavailable(str(error)) from error
    if response.status_code in REQUEST_PROBLEMS:
        raise EmbeddingRejected(f"embedding service answered {response.status_code}")
    if response.status_code >= 400:
        # Overload, a server error, or a status that is about the service and not the photo:
        # 401/403 (it wants a key), 404/405 (MODAL_EMBED_URL is wrong, or the app is stopped),
        # 408 (it timed out). Each can pass, so it is retried; the photo is not blamed.
        raise EmbeddingUnavailable(f"embedding service answered {response.status_code}")
    try:
        body = response.json()
    except ValueError as error:
        raise EmbeddingRejected("embedding service sent an unreadable answer") from error
    reason = _error_reason(body)
    if reason is not None:
        _raise_for_reported_error(reason)
    return _vector_from(body)


def _error_reason(body: Any) -> str | None:
    """The reason in an answer that reports a failure, or None if the answer reports none."""
    if isinstance(body, list) and body:
        body = body[0]
    if isinstance(body, dict) and "error" in body:
        return str(body["error"])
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


def _vector_from(body: Any) -> list[float]:
    try:
        vector = [float(x) for x in body["embedding"]]
    except (ValueError, KeyError, TypeError) as error:
        raise EmbeddingRejected("embedding service sent an unreadable answer") from error
    if len(vector) != EMBEDDING_DIMENSIONS:
        raise EmbeddingRejected(f"expected {EMBEDDING_DIMENSIONS} numbers, got {len(vector)}")
    if not all(math.isfinite(x) for x in vector):
        # pgvector refuses NaN and infinity, so storing it would fail on every try.
        raise EmbeddingRejected("embedding service sent a number that is not finite")
    return vector
