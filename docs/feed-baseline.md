# Feed baseline (task 3.4)

Recorded 2026-10-30 with `manage.py feed_benchmark` (defaults) on a developer laptop, Postgres with pgvector in Docker on the same machine, no HNSW tuning. Synthetic catalog: 2000 products in 6 categories, 20 simulated shoppers, 8 rounds. Treat the milliseconds as a **relative baseline**, not a production forecast: re-run on the real server before trusting them.

## What it checks

- **Quality.** Simulated shoppers each secretly prefer one category and swipe through the real `feed_get` and `swipe_record`. The score is the share of each slate in the preferred category. Round 0 is the cold start (chance, 1 in 6 = 0.17). The 7 + 3 mix caps the score near 0.70.
- **Speed.** p50, p95 and p99 for the feed (new person, person with a taste), one swipe, and the catalog-mean scan.
- Everything runs in a transaction that is rolled back. The command refuses to run with `DEBUG` off.
- There are no recorded swipes yet, so this is a simulation. When real swipes exist, replace the simulated shoppers with a replay of them (hold out each person's last swipes and see whether the feed would have shown them).

## Result

Hit rate by round: 0.17, 0.68, 0.70, 0.70, 0.70, 0.70, 0.70, 0.70. The feed learns a preference after one round and sits on the 7-in-10 ceiling.

| Operation | calls | p50 ms | p95 ms | p99 ms |
| --- | --- | --- | --- | --- |
| feed, new person | 100 | 20.9 | 23.3 | 30.6 |
| feed, person with a taste | 100 | 227.9 | 373.4 | 498.1 |
| swipe | 1077 | 85.3 | 162.7 | 200.2 |
| catalog mean (one scan) | 20 | 33.9 | 42.2 | 44.0 |

Budget (`architecture.md`): feed p95 under 800 ms. The warm feed uses about half of it at 2000 products.

## What the first run found

The first run, before the fix, showed a hit rate of 1.00, above the 0.70 the mix allows. The 200 nearest products were all in the shopper's own category, so the "3 others" slots had no candidates and the whole slate came from one category. Exploration candidates are now fetched separately (nearest products outside the strongest category), and a test covers it. The same change cut the shortlist from 200 to 60 and made cold start skip loading vectors: the new-person feed went from p95 187 ms to 23 ms.

## Where the time goes (not yet optimised)

- **Swipe p95 163 ms.** Every swipe scans the whole catalog for its mean (about 35 ms at 2000 products) and does several small queries. Done since: the mean is remembered for a minute ([`load-test.md`](load-test.md)).
- **Warm feed p95 373 ms.** Two nearest-neighbour queries plus a Python re-rank of about 80 vectors of 512 numbers, plus the mean scan. Candidates for the same cache or for numpy if it becomes the limit.
- The growth plan (`architecture.md`) says to move to an HNSW index at about 10,000 products or when feed p95 goes over budget.

Re-run:

```bash
uv run python manage.py feed_benchmark --catalog-size 2000 --users 20 --rounds 8
```

(needs a migrated local database; add `--json` for a machine-readable report).
