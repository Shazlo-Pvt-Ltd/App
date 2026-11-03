"""Pure: taste-vector update math.

A person's taste is one unit-length vector in the same 512-number space as the product
embeddings. Each swipe nudges it towards (a like) or away from (a dislike) the product:

    taste = normalize(taste + eta * weight * product)

`eta` shrinks as the person swipes more, so early swipes steer a lot and later ones refine.
Vectors are plain sequences of floats: no numpy, because one vector per swipe is cheap and
the heavy ranking is done by pgvector in the database.

The numbers below are starting values taken from the legacy recommender (action weights)
and picked by hand (learning rate). Task 3.4 tunes them against recorded swipes.
"""

import math
from collections.abc import Sequence

Vector = tuple[float, ...]

# How strongly each kind of swipe pulls. Negative pushes away. (Legacy values.)
ACTION_WEIGHTS: dict[str, float] = {
    "like": 1.0,
    "save": 2.0,
    "cart": 4.0,
    "order": 8.0,
    "dislike": -2.0,
}

ETA_START = 0.5  # learning rate for a person's first update
ETA_FLOOR = 0.05  # it never shrinks below this
ETA_HALF_LIFE = 10  # updates after which the rate has halved (before the floor)


def learning_rate(updates_count: int) -> float:
    """Big steps at first, smaller as the person has swiped more."""
    return max(ETA_FLOOR, ETA_START / (1 + updates_count / ETA_HALF_LIFE))


def normalize(vector: Sequence[float]) -> Vector | None:
    """Scale to length 1. A zero vector has no direction, so it gives None."""
    length = math.sqrt(sum(x * x for x in vector))
    if length == 0:
        return None
    return tuple(x / length for x in vector)


def cosine(a: Sequence[float], b: Sequence[float]) -> float:
    """1 means the same direction, 0 unrelated, -1 opposite. 0 if either has no length."""
    _same_size(a, b)
    length = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    if length == 0:
        return 0.0
    return sum(x * y for x, y in zip(a, b, strict=True)) / length


def centered(embedding: Sequence[float], catalog_mean: Sequence[float]) -> Vector | None:
    """The embedding relative to the catalog's average, as a unit vector.

    Product photos all look somewhat alike to the model, so raw embeddings are bunched
    together and a dislike could not push away from anything. Subtracting the catalog mean
    spreads them out. None if the product is exactly the average (no direction).
    """
    _same_size(embedding, catalog_mean)
    return normalize([e - m for e, m in zip(embedding, catalog_mean, strict=True)])


def taste_update(
    taste: Sequence[float] | None,
    product: Sequence[float],
    action: str,
    updates_count: int,
) -> Vector | None:
    """The new taste after one swipe. `product` should already be `centered`.

    - A person with no taste yet starts from their first like (or save, cart, order).
      A first dislike says what they do not want, not what they do, so it changes nothing.
    - If the result would cancel to nothing, the old taste is kept.
    - An unknown action changes nothing (a new kind of swipe must not corrupt taste).
    """
    weight = ACTION_WEIGHTS.get(action)
    direction = normalize(product)
    if weight is None or direction is None:
        return None if taste is None else tuple(taste)
    eta = learning_rate(updates_count)
    if taste is None:
        return normalize([eta * weight * x for x in direction]) if weight > 0 else None
    _same_size(taste, direction)
    moved = normalize([t + eta * weight * x for t, x in zip(taste, direction, strict=True)])
    return moved if moved is not None else tuple(taste)


def _same_size(a: Sequence[float], b: Sequence[float]) -> None:
    if len(a) != len(b):
        raise ValueError(f"vectors differ in length: {len(a)} and {len(b)}")
