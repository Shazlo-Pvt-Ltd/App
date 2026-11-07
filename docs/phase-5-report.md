# Phase 5: Commerce, report

Written 2026-11-08 for the review of draft PR 67 (`core/phase-5-commerce`). Everything is in `shazlo-server/`. The plan and the defaults are in `docs/phase-5-plan.md`.

## 1. What was built

| Checkpoint | Commit | What it holds |
| --- | --- | --- |
| 0 Plan | `e474a73` | The plan, the defaults, the checkpoint list |
| 1 Celery flow | `b15e7e3`, `ef45660` | Three queues, routing, a beat schedule, one log line per task, a split production worker, a test with a real worker |
| 2 Pure logic | `f02fa1e` | The order state machine, the money maths, the stock maths, order numbers |
| 3 Tables | `3bc1235` | Inventory, Order, OrderItem, OrderStatusEvent, StockReservation, OutboxEvent, and the database rules on them |
| 4 Stock | `9b52c28` | `stock_set`, lock, check, reserve, release, commit, restock; the last-unit race test; demo stock in the seed |
| 5 `orderPlace` service | `9a282d2` | The checkout transaction with idempotency and one order per vendor |
| 6 GraphQL | `c0a2bb5` | `orderPlace`, `orders`, `order`; the `order` swipe for the feed |
| 7 Changes and returns | `4651312` | The one function that changes an order's status; customer cancel; vendor and admin actions as services; returns |
| 8 Timers | `da7c81f` | Reminder, auto-cancel, unpaid online cancel, safety sweep |
| 9 Payments | `2d136f1` | Cash and UPI collected, refunds, refund on cancel |
| 10 Razorpay | `5eca1f0` | Client, webhook, payment intent, behind a switch |
| 11 Push | `06c791a` | Notifications about orders |
| Review fixes | `e6d102e` | The problems an independent review found (section 9) |
| 12 Close-out | the commit after `e6d102e` | Postman orders requests, a runner for the collection, docs, this report |

## 2. How it was checked

**Automated tests.** Every checkpoint ships its own tests and the full suite was run before each commit with ruff, ruff format, mypy, the import-linter contracts, `manage.py check`, `makemigrations --check` and the schema export. Tests that matter for races use real threads, each with its own database connection, released together by a barrier (`shazlo/orders/tests/parallel.py`).

**Mutation checks.** For every protection I broke it on purpose and ran the tests. If no test failed, either the protection was redundant or a test was missing. Results (my own run logs):

| Checkpoint | Broken on purpose | Caught at once | Caught after I added or fixed a test | Redundant (equivalent) |
| --- | --- | --- | --- | --- |
| 1 Celery | 5 | 4 | 1 (the first "real worker" test passed with no worker; rewritten) | 0 |
| 2 Pure logic | 13 | 12 | 0 | 1 |
| 4 Stock | 7 | 5 | 1 (the lock order was untested) | 1 |
| 5 Checkout | 11 | 11 | 0 | 0 |
| 6 GraphQL | 9 | 9 | 0 | 0 |
| 7 Changes and returns | 20 | 19 | 1 (a return for another person's order leaked that it exists) | 0 |
| 8 Timers | 11 | 10 | 0 | 1 |
| 9 Payments | 17 | 15 | 1 (the forward-only payment status) | 1 |
| 10 Razorpay | 21 | 21 | 0 | 0 |
| 11 Push | 18 | 17 | 1 (cancel from confirmed was not announced in any test) | 0 |
| Review fixes | 20 | 20 | 0 | 0 |
| **Total** | **152** | **143** | **5** | **4** |

Checkpoint 3 has no mutation row: its tests are the database constraints themselves. The four redundant ones: the `Stock` constructor already rejects what the explicit guard in `set_on_hand` rejects (once in the pure module and once in the stock service); the reminder's "already sent" check under the lock does what the query filter does; and the order row lock already serialises what a lock on the payment row would. They are kept as a second line of defence.

**The Postman collection.** It has 103 requests. `test_postman_collection.py` parses every GraphQL request against `schema.graphql` and checks that every `{{variable}}` is defined (it fails on a typo or an undefined variable: both were tried). `test_postman_run.py` plays folders 1 and 6 to 9 (public, catalog and feed, closets, cart, orders) against the real server code with fake Firebase tokens, and runs each request's own test script with a small stand-in for Postman's `pm` object under Node. 94 assertions pass; two wrong expectations planted on purpose were both reported. This is not the Postman application itself.

## 3. Corrections to earlier statements

- Commit `c0a2bb5` says "fifteen mutations": it was 9.
- Commit `4651312` says "24 return tests": it was 20.
- Commit `2d136f1` says "twenty-one mutations, nineteen caught": it was 17 (15 caught at once, 1 after a test, 1 redundant).
- I said earlier that the `consume_swipes` production service would crash-loop (it sits behind a compose profile, so it does not), and that the Firebase deletion was a Celery task (it was a management command; it now has a beat task).

## 4. Decisions I made that you should confirm

These follow `docs/phase-5-plan.md` section 4 (defaults) and section 7 (rules fixed in checkpoint 2), plus these choices made while building:

1. **`shipped` is a dead end except `delivered`.** A delivery that fails (a customer refuses cash on delivery) has no move yet.
2. **Lines of one vendor with different commission rates** make checkout answer `catalog_updating` (try again) rather than choose one.
3. **Returns** cover whole lines only; one open return per order; approved goods are assumed resaleable and go back on the shelf; the refund amount is chosen by the admin, and a returned order is completed (`refunded`) once at least the value of the returned goods has gone back (a smaller refund, or one that leaves out the delivery fee, are treated differently: see the tests). A returned order with nothing to refund is closed by `order_close_returned`.
4. **A repeated idempotency key returns the first checkout's orders** even if the cart or address changed since; the API design's `idempotency_conflict` is not raised.
5. **Online payment:** one Razorpay order for the whole checkout; if Razorpay cannot be reached the orders are cancelled at once. A captured amount that is not exactly what was asked is not accepted (logged as an error, answered 200 so the provider does not retry it).
6. **A cash or UPI payment is collected only after delivery**, for exactly the order total.
7. **The delivery fee is per order**, default 0; no discounts exist yet.
8. **Cash orders reserve stock without an expiry.** They are released by cancel or the 48-hour auto-cancel; a confirmed order keeps its reservation until it ships.
9. **Only the webhook marks an online order paid;** a late capture for an already cancelled order is refunded in full.
10. **Push** does not announce cash collected; it announces a payment received only for orders still alive.
11. **Starting an online payment holds the person's row** while Razorpay is asked (at most its 15-second timeout). This is a deliberate exception to the rule of no network call under a lock: it is what stops an app retry from making a second Razorpay order. It only delays that same person's other changes.
12. **An online refund is claimed for five minutes while it is sent,** and a sweep every ten minutes sends any that never reached Razorpay. Before sending, Razorpay is asked whether it already holds a refund with our refund id.
13. **A captured payment of the wrong amount is not accepted,** the unpaid timer leaves that order alone, and an hourly job logs an error listing such events. There is no automatic refund or alert channel beyond the log: a person has to act.

## 5. What is NOT verified

- **Razorpay:** the client, the webhook shapes and the amounts are written from Razorpay's public documentation and tested against a fake and a mocked HTTP layer. No Razorpay account was used. Run one test-mode payment, one refund and one replayed webhook before switching `ONLINE_PAYMENTS_ENABLED` on.
- **Razorpay's refund listing** (`GET /payments/{id}/refunds` returning the notes we sent) is what the duplicate-refund protection relies on; it is from the documentation and untested against Razorpay.
- **Firebase Cloud Messaging:** same. Send one real message from staging first. The service account that deletes Firebase users must be allowed to send messages.
- **The Postman application:** the scripts were run with a stand-in, not in Postman, and with fake Firebase tokens, not real ones. Folders 0 to 5 and 10 (Google sign-in, sign-up, account deletion) were not run.
- **Load:** nothing was load tested. Locks are held per order, per cart, per person and per stock row, which should scale to the targeted volume, but that is a judgement, not a measurement.
- **Real data:** migrations were applied to a fresh database only.
- **The order timers on a real worker:** they ran eagerly in tests and as plain functions; only the embedding task was run on a real worker thread.
- **Time zones and daylight:** order numbers use the local year; nothing else depends on it.

## 6. Known gaps (not built)

- The signed `/internal/v1` endpoints and the outbox publisher (Phase 6): the services they will call exist and are tested directly (section 7).
- An `eta` for orders (the field is always null), a path for a failed delivery, partial returns by quantity, discounts and coins, order search, guest checkout.
- Parked by you earlier: the reconcile task for embeddings that never ran, a database rule that a closet has exactly one owner, and parallel tests for swipes, closet joins and the event inbox.
- Closets and carts of deleted users are not cleaned up; the public closet preview has no rate limit.

## 7. Phase 6 handoff: what each endpoint should call

| Internal command (architecture.md 5.1) | Service to call | Notes |
| --- | --- | --- |
| `PUT /inventory/{variant_id}` | `inventory.stock_set(variant_id, on_hand, expected_version=)` | Errors `stale_version`, `below_reserved` (the design names them `version_conflict`, `stock_below_reserved`) |
| `orders/{id}/confirm` | `transitions.order_confirm(order_id, actor=, vendor_id=)` | `payment_pending` for an unpaid online order |
| `orders/{id}/ship` | `transitions.order_ship(..., courier=, tracking_ref=)` | Commits the stock |
| `orders/{id}/cancel` | `transitions.order_cancel_by(order_id, actor=, reason=, vendor_id=)` | A reason is required; refunds a paid order |
| `orders/{id}/deliver` | `transitions.order_deliver(order_id)` | |
| `orders/{id}/payment-collected` | `payments.payment_collect(order_id, amount_paise, reference)` | Exactly the order total |
| `orders/{id}/refund` | `refunds.refund_issue(order_id, amount_paise, reason)` then `refunds.refund_process(...)` for cash and UPI | Online refunds go through Razorpay and finish with its webhook |
| `returns/{id}/decision` | `returns.return_decide(return_id, approve=, decline_reason=, vendor_id=)` | |
| `versions`, `resend`, `events` | `OutboxEvent` rows (type, aggregate id, version, payload) | The publisher and its retries are Phase 6 |

All of them take `vendor_id` where a vendor must only reach its own orders (a mismatch looks like a missing order), return the order, and are safe to repeat.

## 8. Running it

- Local: `make up`, `make migrate`, `make run`, and `make worker WORKER_POOL=solo` on Windows (and `make beat`). Demo data: `manage.py seed_demo_catalog` (products, embeddings and stock). The pincode list: `manage.py load_serviceable_pincodes`.
- New settings (all optional, with safe defaults): `ONLINE_PAYMENTS_ENABLED`, `USE_RAZORPAY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `USE_FCM`, `ORDER_DELIVERY_FEE_PAISE`, `ORDER_CONFIRM_REMINDER_HOURS`, `ORDER_AUTO_CANCEL_HOURS`, `ONLINE_PAYMENT_TIMEOUT_MINUTES`. The server refuses to start with online payments or push switched on and a key missing.
- Production: the worker for `default` and `notifications` and the one for `embeddings` are separate services in `deploy/docker-compose.prod.yml`; beat must run once.
- To turn online payment on: the five steps in section 5 first, then set the switch and the keys, and register `POST /api/v1/webhooks/razorpay` in the Razorpay dashboard with the same secret.

## 9. Independent review

After the code was finished, a reviewer that had not seen my conclusions read the order code for races, money errors, access leaks, replays, transaction boundaries, state-machine holes and crash safety. It reported 11 findings. I checked each against the code and its probes, and all 11 were real; they are fixed in `e6d102e`, each with a regression test that fails without the fix, and 20 mutations of the fixes were all caught.

| # | Finding | Severity | Outcome |
| --- | --- | --- | --- |
| 1 | A refund could be sent to Razorpay twice (a timeout after Razorpay accepted it, or a task run twice); the second call could also wrongly mark the refund failed | high | Fixed: the refund is claimed first, and Razorpay is asked what it already holds before sending |
| 2 | A refund whose task was never queued (broker down at commit) or ran out of retries stayed pending for ever | high | Fixed: a beat sweep sends such refunds and logs one pending over a day; commit callbacks no longer break each other |
| 3 | A cash order replayed as ONLINE got a Razorpay order and an online payment | medium-high | Fixed: only online orders can start a payment |
| 4 | Two payment starts at once made two Razorpay orders and two sets of payments | medium | Fixed: starts are serialised per person (decision 11) |
| 5 | A 100-paise goodwill refund closed a returned order | medium | Fixed: it closes when the returned goods' value has gone back |
| 6 | A captured payment of the wrong amount was logged and forgotten, and the timer then cancelled the order | medium | Partly fixed: the timer leaves it alone and an hourly job reports it; a person still has to resolve it (decision 13) |
| 7 | A cash order returned before its cash was recorded could never leave `returned` | medium | Fixed: `order_close_returned` (Phase 6 must expose it) |
| 8 | After a failed payment attempt the app could not get the payment intent again | low-medium | Fixed |
| 9 | One order that could not be cancelled blocked the timer batch behind it; the oldest orders were not taken first; asking Razorpay had no time budget | low-medium | Fixed |
| 10 | A second capture event for an already refunded payment made the webhook fail for ever | low | Fixed |
| 11 | One failing on-commit callback stopped the others | low | Fixed (`robust=True`) |

The reviewer also noted two things it considered design choices, which I left: there is no "expected total" check, so a price that changes between the cart and the checkout is applied silently (the order stores the catalog version it was priced at), and `orderPlace` with a reused key returns the first checkout even if the request differs (decision 4).

What it did not cover: the cart and closet GraphQL beyond the cart lock, the Postman collection, the push message content, and performance. It found no lock-ordering or deadlock problem, no access leak, and no way to refund more than was paid. A human review is still needed; this was one reader.
