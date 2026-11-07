# Phase 5: Commerce, plan and checkpoints

Written 2026-11-04. Applies to `shazlo-server/`. Base: `main` at the end of Phase 4 (PR 66).

## 1. What Phase 5 delivers

A signed-up customer can place an order from the cart (cash or UPI on delivery at launch), see their orders, cancel, and ask for a return. Stock is reserved so two buyers cannot both get the last unit. Timers send reminders and cancel unconfirmed orders. Online payment (Razorpay) is built and switched off. Push notifications follow each change.

Not in this phase: the signed HTTP endpoints that let the vendor-admin service confirm, ship and deliver (Phase 6). The actions themselves are built here as services and tested directly. Phase 6 only exposes them.

## 2. How we work on this pull request

- One branch, `core/phase-5-commerce`, one draft pull request.
- Work is split into checkpoints (section 5). Each checkpoint is one commit, pushed to the draft PR.
- **After each commit I stop.** The next checkpoint starts only after you have reviewed the commit and said to continue. A change you ask for is made as a new commit on top (or an amended commit if you prefer), and I stop again.
- Every commit must be green on its own: ruff, mypy, import-linter, `check`, `makemigrations --check`, schema export, and the tests.
- Money, stock and state changes get a test that fails when the protection is removed (a mutation check), and I show the result.

## 3. Design in brief

**Layers.** Everything lives in `shazlo.orders` (it sits above `catalog`, beside `feed` and `closets`). Orders may read the catalog and the cart. Calls between `orders` and `feed` or `closets` go through the `shazlo.api` layer, as `closetAddToCart` does.

**Pure logic first** (no Django, golden tests): the order state machine, the money maths, and the stock maths.

**Tables** (`docs/04-database-design.md` 20 to 30): `Inventory`, `StockReservation`, `Order`, `OrderItem`, `OrderStatusEvent`, `Payment`, `Refund`, `Return`, `ReturnItem`, and a small `OutboxEvent`. Each table arrives in the checkpoint that first uses it. Money is whole paise, with database checks.

**`orderPlace`** is one transaction: check the idempotency key; check the address and pincode; re-read the cart and prices on the server; lock the inventory rows in ascending id order; reserve stock or fail with `stock_unavailable`; create one order per vendor with a price and commission snapshot, items, status events and outbox rows; clear the cart; record an `order` swipe.

**State machine.** `placed`, `confirmed`, `shipped`, `delivered`, `cancelled`, `return_requested`, `returned`, `refunded`. All moves go through one function that rejects illegal ones and writes an `OrderStatusEvent`.

## 4. Defaults I will use unless you say otherwise (please confirm at checkpoint 0)

| # | Question | Default |
| --- | --- | --- |
| 1 | Reserve stock? ADR 0006 says no reservation in the MVP; the architecture and build plan say reserve and test the last-unit race | Reserve (follow the build plan) |
| 2 | Where do stock numbers come from? The vendor-admin "set stock" call is Phase 6 | A `stock_set` service now, plus demo stock in the seed command; a variant with no inventory row counts as out of stock |
| 3 | Timings | Vendor confirmation window 24 hours; reminder at 12 hours; auto-cancel at 48 hours; online unpaid timeout 15 minutes |
| 4 | Delivery fee and discounts | Fixed delivery fee from a setting, starting at 0; no discounts or coins (open question Q9) |
| 5 | Return window | 7 days after delivery |
| 6 | Order number | `SHZ-` plus year plus a six-digit database sequence |
| 7 | Payment methods offered | Cash and UPI on delivery; `ONLINE` only when `online_payments_enabled` is on (default off) |
| 8 | Razorpay and push credentials | Not needed to build and test: fakes behind an interface. Needed before turning either on |

## 5. Checkpoints

| # | Commit | Contents | You review |
| --- | --- | --- | --- |
| 0 | Plan | This document | The plan and the defaults above |
| 1 | Celery flow | Three queues (`default`, `notifications`, `embeddings`) with routing; a beat schedule with the Firebase deletion sweep every 10 minutes (new task `shazlo/auth/tasks.py`); one log line per task run; `make worker` runs every queue locally (`WORKER_POOL=solo` on Windows); production gets a separate `worker-embeddings`; tests for the configuration and a real worker running a real task. Local workers run natively, not in the local compose (see the commit note) | Settings, tasks, compose, tests |
| 2 | Pure logic | State machine, money maths, stock maths, golden tests | Rules and numbers |
| 3 | Models | `Inventory`, `StockReservation`, `Order`, `OrderItem`, `OrderStatusEvent`, `OutboxEvent`, migration, constraint tests | Tables and constraints |
| 4 | Stock | `stock_set`, reserve, release, commit services; demo stock in the seed; **concurrency test** | Locking |
| 5 | `orderPlace` service | The transaction, idempotency, per-vendor split, the `order` swipe | The core transaction |
| 6 | `orderPlace` API | GraphQL `orderPlace`, `orders`, `order`; permissions, rate limit; schema export; API doc | API shape |
| 7 | Cancel, vendor actions, returns | `orderCancel`, `order_confirm`, `order_ship`, `order_deliver`, `returnRequest` and decisions, as services and GraphQL where customer-facing | Transitions |
| 8 | Timers | Reminder, auto-cancel, expire reservations, unpaid timeout on beat; frozen-time tests | Timer rules |
| 9 | Payments | `Payment`, `Refund`, cash and UPI collected, refund service | Money paths |
| 10 | Razorpay | Client behind an interface, signed webhook, idempotent by event id, `online_payments_enabled` switch off by default | Webhook safety |
| 11 | Push | FCM client behind an interface, task after commit, retries, dead-token cleanup | Notification rules |
| 12 | Close-out | Postman requests for orders, docs, mutation-check report, final full verification | Everything |

## 6. Risks

- Money and stock errors are costly: the pure logic comes first and the concurrency test is mandatory.
- A price can change between cart and order: the order stores the catalog version it was priced at.
- The `order` swipe touches the feed's taste code: it gets its own test.
- The pull request will be large. The checkpoints exist so each commit can be read on its own.

## Status

All checkpoints are done and pushed to draft PR 67, followed by a commit that fixes what an independent review found. The numbers, the assumptions, what is unverified and the review findings are in `docs/phase-5-report.md`. Section 7 below is superseded in one place: a returned order is now closed once the value of the returned goods has been refunded, not by any refund (rule 3 of the report's decisions).

## 7. Rules fixed in checkpoint 2 (please confirm; each is one line to change)

1. **Who may move an order where** is the table in `shazlo/orders/states.py`, repeated in `tests/test_states.py`. Customer: cancel from `placed` or `confirmed`, ask for a return after `delivered`. Vendor: confirm, ship, cancel, decide a return. Admin: all vendor steps plus `delivered` and refunds. System (timers, webhook): auto-cancel `placed`, finish a refund.
2. **No way out after `shipped` except `delivered`.** A delivery that fails (customer refuses cash on delivery, wrong address) has no move yet. Decide whether `shipped -> cancelled` should exist, for admin only.
3. **A declined return** puts the order back to `delivered`.
4. **Online orders** can be confirmed only when paid. Cash and UPI on delivery can be confirmed at once.
5. **Commission** is worked out once on the goods subtotal (not line by line, not on the delivery fee), rounded half up to the paisa. The vendor's net is the subtotal minus commission. The delivery fee is not the vendor's.
6. **Delivery fee** applies once per order, so a cart with two vendors pays it twice (two deliveries). Starts at 0.
7. **One vendor's lines must all carry the same commission rate.** If they differ (a rate change still travelling through the catalog copy) the pricing function refuses. Checkpoint 5 decides what the checkout does then.
8. **Stock** can never be counted below what is reserved. An order is all or nothing: if any line is short, none is reserved, and every short line is reported.
9. **Return window** is open to the second, `delivered_at + window days`. A product with a window of 0 cannot be returned.
