# Load test: feed and checkout

How many people can shop at once before it gets slow? Measured on 2026-12-24 with
`shazlo-server/loadtest/shop_load.py`. A shopper there does what the app does: ten cards at a time,
a swipe about every second and a half, sent in batches of five; opens one product in five; now and
then buys something with cash on delivery.

**Machine:** one Linux VM with 4 CPUs, on which the shoppers, two or four web processes, Postgres
and Redis all run. The numbers say what such a machine does. Run it again on the real one.

## Result

| Web processes, products | Shoppers at once | Requests/s | Failed | Feed p50 | Feed p95 | Swipes p95 | Checkout (start, confirm) p95 | Web memory |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2, 2,000 | 50 | 24 | 0 | 77 ms | 190 ms | 200 ms | 89 and 150 ms | 363 MB |
| 2, 2,000 | **100** | 42 | 0 | 140 ms | **370 ms** | 480 ms | 210 and 310 ms | 385 MB |
| 2, 2,000 | 150 | 52 | 0 | 870 ms | 1,500 ms | 1,600 ms | 1,300 and 1,200 ms | 453 MB |
| 4, 2,000 | 200 | 77 | 0 | 300 ms | 1,100 ms | 1,200 ms | 930 and 790 ms | 811 MB |
| 2, 10,000 | 50 | 21 | 0 | 210 ms | 320 ms | 190 ms | 75 and 200 ms | 369 MB |
| 2, 10,000 | 100 | 42 | 0 | 430 ms | 2,600 ms | 720 ms | 440 and 550 ms | 439 MB |

- **The limit is a little over 100 people swiping at the same moment** with 2 web processes and
  2,000 products: the feed stays well under its budget (p95 under 800 ms, `architecture.md` 9.1).
  At 150 it does not. Past the limit requests get slow; none failed.
- **What runs out is the CPU of the web processes.** Postgres used a third of one CPU. So the first
  thing to raise is `WEB_CONCURRENCY`, up to the number of CPUs, and `WEB_MEMORY` with it: count
  about 210 MB for each process.
- **With 10,000 products the database's search for the nearest ones takes over**, and the limit
  halves. That is the point at which `architecture.md` plans the HNSW index.

## 200 people after the last 20 pieces

All in the same second. Exactly 20 were sold, 180 people were told it is sold out, nothing failed.
After each run the script also counts that every reserved piece belongs to an order, every finished
checkout has one order and every order one `order.placed` event for the vendor.

## What the test found, and what was changed

| Found | Effect | Now |
| --- | --- | --- |
| The average of all embeddings was calculated again for every feed and every single swipe | Feed p95 of 1,300 ms with 100 shoppers | Each web process remembers it for a minute |
| Caddy kept connections to `web` open, and a web process that restarted itself (each does after about 2,000 requests, so every minute or two at this load) closed them under a request | 8 of 6,861 requests got a 502 | 0 of 16,249: a new connection for each request, and a process that stops waits a second for the request on a connection it has just accepted |
| The same while `web` is replaced by a deploy | 84 of 3,302 | 0 of 3,229: Caddy keeps trying to connect for up to 10 seconds. The longest wait was 2.2 s |
| Every deliberate refusal ("sold out", "sign in again") was logged as an error with a traceback | Real errors could not be seen | Only unexpected errors are logged as errors |

Tried without effect: more database connections for each web process (10 instead of 4).

If more is needed before adding CPUs: a swipe costs about 7 ms of CPU and 12 queries, and there are
ten for every feed, so that is where to look first; then the feed, which reads and ranks 80
embeddings in Python (about 30 ms).

## Run it

With Postgres and both Redis instances up (`make up`), from `shazlo-server`:

```bash
uv run python loadtest/shop_load.py --shoppers 50,100,150
```

It uses its own database, `shazlo_loadtest`, and Core with production's settings, gunicorn and only
the app's registered queries. The numbers of two runs differ by up to a third near the limit.
Sign-in has a test of its own, `loadtest/auth_load.py`; its results are in
`auth-firebase-design.md` 10.1.
