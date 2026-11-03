"""Modal embedding service client (httpx, timeouts + retries).

Turns a product photo into the 512 numbers the feed compares (CLIP). With USE_MODAL off (local
development and tests) it returns a deterministic fake instead, so nothing needs a network.

The request and response shape is an ASSUMPTION until the service's real contract is
confirmed: POST MODAL_EMBED_URL with {"image_url": ...} and a bearer token, answered with
{"embedding": [512 numbers]}. Only `_call_modal` knows it.
"""

import hashlib
import math

import httpx
from django.conf import settings

EMBEDDING_DIMENSIONS = 512
MODEL_VERSION = "clip-v1"
TIMEOUT_SECONDS = 20.0


class EmbeddingUnavailable(Exception):
    """The service could not be reached or is overloaded. Worth trying again later."""


class EmbeddingRejected(Exception):
    """The service will never embed this image (bad URL, not an image). Do not retry."""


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
    try:
        response = httpx.post(
            settings.MODAL_EMBED_URL,
            json={"image_url": image_url},
            headers={"Authorization": f"Bearer {settings.MODAL_TOKEN}"},
            timeout=TIMEOUT_SECONDS,
        )
    except httpx.HTTPError as error:  # timeouts, connection failures
        raise EmbeddingUnavailable(str(error)) from error
    if response.status_code == 429 or response.status_code >= 500:
        raise EmbeddingUnavailable(f"embedding service answered {response.status_code}")
    if response.status_code >= 400:
        raise EmbeddingRejected(f"embedding service answered {response.status_code}")
    try:
        vector = [float(x) for x in response.json()["embedding"]]
    except (ValueError, KeyError, TypeError) as error:
        raise EmbeddingRejected("embedding service sent an unreadable answer") from error
    if len(vector) != EMBEDDING_DIMENSIONS:
        raise EmbeddingRejected(f"expected {EMBEDDING_DIMENSIONS} numbers, got {len(vector)}")
    return vector
