"""Offline evaluation and latency benchmark for the feed (task 3.4).

There are no real users or recorded swipes yet, so the evaluation is a simulation. It builds a
synthetic catalog (a few categories whose embeddings cluster, with a shared component so
they are "bunched" like real CLIP vectors), makes shoppers who each secretly prefer one
category, and lets them swipe through the real `feed_get` and `swipe_record` for a few rounds.

Two things come out:
- quality: the share of each slate that is in the shopper's preferred category, round by
  round. Round 0 is the cold start (about 1 in the number of categories); learning should
  lift it towards the 7-in-10 ceiling the mix allows;
- speed: p50/p95/p99 milliseconds for the feed query (cold and warm), a swipe, and the
  catalog-mean scan, measured against the real database.

Everything runs inside a transaction that is rolled back, so nothing is left behind.
When recorded swipes exist, replace the simulated shoppers with a replay of them.
"""

import math
import random
import time
import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass

from django.db import transaction

from shazlo.catalog.models import (
    EMBEDDING_DIMENSIONS,
    CatalogItem,
    ProductEmbedding,
    VariantStock,
)
from shazlo.feed.models import SwipeEvent
from shazlo.feed.selectors import catalog_mean_embedding
from shazlo.feed.services import SwipeData, feed_get, swipe_record
from shazlo.users.models import User
from shazlo.users.services import user_create_guest

LIKE_WHEN_PREFERRED = 0.9  # a shopper usually likes what they prefer...
DISLIKE_WHEN_OTHER = 0.3  # ...and only sometimes bothers to dislike the rest
SHARED_WEIGHT = 2.0  # how strongly every product leans the same way (the "bunching")
NOISE = 0.03  # per-number spread of products inside a category


@dataclass(frozen=True)
class Latency:
    count: int
    p50_ms: float
    p95_ms: float
    p99_ms: float


@dataclass(frozen=True)
class Report:
    catalog_size: int
    categories: int
    users: int
    hit_rate_by_round: list[float]  # round 0 is the cold start
    random_baseline: float  # what a feed with no taste would score by chance
    feed_cold: Latency
    feed_warm: Latency
    swipe: Latency
    catalog_mean: Latency


def percentile(values: Sequence[float], q: float) -> float:
    """The q-th percentile (0 to 100), nearest-rank. 0 for no values."""
    if not values:
        return 0.0
    ordered = sorted(values)
    rank = max(1, math.ceil(q / 100 * len(ordered)))
    return ordered[rank - 1]


def latency(seconds: Sequence[float]) -> Latency:
    ms = [s * 1000 for s in seconds]
    return Latency(len(ms), percentile(ms, 50), percentile(ms, 95), percentile(ms, 99))


def run(
    catalog_size: int = 2000,
    categories: int = 6,
    users: int = 20,
    rounds: int = 8,
    feed_calls: int = 100,
    seed: int = 1,
) -> Report:
    """Seed, simulate and measure, then roll everything back."""
    rng = random.Random(seed)  # noqa: S311
    with transaction.atomic():
        _seed_catalog(catalog_size, categories, rng)
        shoppers = [(user_create_guest(), rng.randrange(categories)) for _ in range(users)]
        newcomers = [user_create_guest() for _ in range(users)]
        swipe_seconds: list[float] = []
        hit_rates = _simulate(shoppers, rounds, rng, swipe_seconds)
        report = Report(
            catalog_size=catalog_size,
            categories=categories,
            users=users,
            hit_rate_by_round=hit_rates,
            random_baseline=1 / categories,
            feed_cold=latency(_time_feeds([u for u in newcomers], feed_calls, rng)),
            feed_warm=latency(_time_feeds([u for u, _ in shoppers], feed_calls, rng)),
            swipe=latency(swipe_seconds),
            catalog_mean=latency(_time(catalog_mean_embedding, 20)),
        )
        transaction.set_rollback(True)
    return report


def _unit(values: list[float]) -> list[float]:
    length = math.sqrt(sum(v * v for v in values))
    return [v / length for v in values]


def _seed_catalog(size: int, categories: int, rng: random.Random) -> None:
    common = [rng.gauss(0, 1) for _ in range(EMBEDDING_DIMENSIONS)]
    centres = [
        _unit([SHARED_WEIGHT * c + rng.gauss(0, 1) for c in common]) for _ in range(categories)
    ]
    items: list[CatalogItem] = []
    embeddings: list[ProductEmbedding] = []
    stock: list[VariantStock] = []
    vendor_id = uuid.uuid4()  # one shop sells everything: the feed shows only buyable pieces
    for n in range(size):
        category = n % categories
        variant_id = uuid.uuid4()
        price = {"price_paise": 50000, "mrp_paise": 50000}
        item = CatalogItem(
            source=CatalogItem.Source.VENDOR,
            vendor_id=vendor_id,
            vendor_name="Benchmark shop",
            commission_bps=1500,
            title=f"Benchmark product {n}",
            category_slug=f"cat-{category}",
            category_name=f"Category {category}",
            gender=CatalogItem.Gender.WOMEN,
            min_price_paise=50000,
            max_price_paise=50000,
            variants=[{"id": str(variant_id), "size": "M", "color": "Red", **price}],
            feed_eligible=True,
        )
        items.append(item)
        stock.append(VariantStock(variant_id=variant_id, product=item, in_stock=True))
        vector = _unit([c + rng.gauss(0, NOISE) for c in centres[category]])
        embeddings.append(
            ProductEmbedding(
                product=item,
                model_version="bench",
                embedding=vector,
                source_image_url="https://bench.example.test/i.jpg",
            )
        )
    CatalogItem.objects.bulk_create(items, batch_size=500)
    ProductEmbedding.objects.bulk_create(embeddings, batch_size=500)
    VariantStock.objects.bulk_create(stock, batch_size=500)


def _simulate(
    shoppers: list[tuple[User, int]], rounds: int, rng: random.Random, swipe_seconds: list[float]
) -> list[float]:
    """Each round every shopper gets a slate and swipes it. Returns the average hit rate."""
    hit_rates = []
    for _ in range(rounds):
        hits: list[float] = []
        for user, preferred in shoppers:
            slate = feed_get(user, rng=rng)
            wanted = f"cat-{preferred}"
            if slate.items:
                hits.append(sum(i.category_slug == wanted for i in slate.items) / len(slate.items))
            for position, item in enumerate(slate.items):
                action = _react(item.category_slug == wanted, rng)
                if action is None:
                    continue
                started = time.perf_counter()
                swipe_record(
                    user,
                    SwipeData(
                        product_id=item.pk,
                        action=action,
                        client_event_id=uuid.uuid4(),
                        slate_id=slate.slate_id,
                        position=position,
                    ),
                )
                swipe_seconds.append(time.perf_counter() - started)
        hit_rates.append(sum(hits) / len(hits) if hits else 0.0)
    return hit_rates


def _react(preferred: bool, rng: random.Random) -> SwipeEvent.Action | None:
    if preferred:
        return SwipeEvent.Action.LIKE if rng.random() < LIKE_WHEN_PREFERRED else None
    return SwipeEvent.Action.DISLIKE if rng.random() < DISLIKE_WHEN_OTHER else None


def _time_feeds(users: list[User], calls: int, rng: random.Random) -> list[float]:
    seconds = []
    for n in range(calls):
        user = users[n % len(users)]
        started = time.perf_counter()
        feed_get(user, rng=rng)
        seconds.append(time.perf_counter() - started)
    return seconds


def _time(function: Callable[[], object], calls: int) -> list[float]:
    seconds = []
    for _ in range(calls):
        started = time.perf_counter()
        function()
        seconds.append(time.perf_counter() - started)
    return seconds
