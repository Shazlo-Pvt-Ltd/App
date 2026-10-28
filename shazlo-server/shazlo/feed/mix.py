"""Pure: 7 + 3 mix and cold-start fallback.

A slate is 10 products: 7 from the person's strongest category, 3 from others, so the
feed feels focused but still shows them something new. Candidates arrive already ranked
(best first) from the database; nothing here touches a database or the clock.
"""

import random
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass

SLATE_SIZE = 10
MAIN_SHARE = 7


@dataclass(frozen=True)
class Candidate:
    product_id: str
    category: str


def build_slate(
    ranked: Sequence[Candidate], size: int = SLATE_SIZE, main_share: int = MAIN_SHARE
) -> list[Candidate]:
    """Pick `size` products from candidates ranked best first.

    The strongest category is the one the best-ranked candidate belongs to. We take its
    `main_share` best, then the best of every other category in rank order (one each
    first, so the extras are varied). If either side runs short the other fills in, so
    the slate is as full as the candidates allow. Exploration items are spread through
    the slate (one after every two main items) instead of all landing at the end.
    """
    if not ranked or size <= 0:
        return []
    strongest = ranked[0].category
    main = [c for c in ranked if c.category == strongest]
    others = [c for c in ranked if c.category != strongest]

    explore_share = size - min(main_share, size)
    picked_others = _varied(others, explore_share)
    picked_main = main[: size - len(picked_others)]
    # main fell short: let more of the others fill the slate
    if len(picked_main) + len(picked_others) < size:
        picked_others = _varied(others, size - len(picked_main))
    return _interleave(picked_main, picked_others)


def cold_start_slate(
    candidates: Sequence[Candidate], rng: random.Random, size: int = SLATE_SIZE
) -> list[Candidate]:
    """A varied slate for someone with no taste yet: shuffled, then spread across categories.

    The caller supplies the random generator (seeded in tests), so this is deterministic.
    """
    shuffled = list(candidates)
    rng.shuffle(shuffled)
    return _varied(shuffled, size)


def _varied(candidates: Sequence[Candidate], count: int) -> list[Candidate]:
    """Up to `count` candidates, taking turns across categories, each in the given order."""
    by_category: dict[str, list[Candidate]] = defaultdict(list)
    for candidate in candidates:
        by_category[candidate.category].append(candidate)
    queues = list(by_category.values())  # categories keep first-seen order
    picked: list[Candidate] = []
    depth = 0
    while len(picked) < count and any(depth < len(q) for q in queues):
        for queue in queues:
            if depth < len(queue) and len(picked) < count:
                picked.append(queue[depth])
        depth += 1
    return picked


def _interleave(main: list[Candidate], extras: list[Candidate]) -> list[Candidate]:
    """Two main items, then one extra, repeating; leftovers go at the end."""
    out: list[Candidate] = []
    main_left, extras_left = list(main), list(extras)
    while main_left or extras_left:
        for _ in range(2):
            if main_left:
                out.append(main_left.pop(0))
        if extras_left:
            out.append(extras_left.pop(0))
    return out
