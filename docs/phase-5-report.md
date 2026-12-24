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
| 7 | A cash order returned before its cash was recorded could never leave `returned` | medium | Fixed: `order_close_returned` (`POST /internal/v1/orders/{id}/close-return`) |
| 8 | After a failed payment attempt the app could not get the payment intent again | low-medium | Fixed |
| 9 | One order that could not be cancelled blocked the timer batch behind it; the oldest orders were not taken first; asking Razorpay had no time budget | low-medium | Fixed |
| 10 | A second capture event for an already refunded payment made the webhook fail for ever | low | Fixed |
| 11 | One failing on-commit callback stopped the others | low | Fixed (`robust=True`) |

The reviewer also noted two things it considered design choices, which I left: there is no "expected total" check, so a price that changes between the cart and the checkout is applied silently (the order stores the catalog version it was priced at), and `orderPlace` with a reused key returns the first checkout even if the request differs (decision 4).

What it did not cover: the cart and closet GraphQL beyond the cart lock, the Postman collection, the push message content, and performance. It found no lock-ordering or deadlock problem, no access leak, and no way to refund more than was paid. A human review is still needed; this was one reader.

## 10. Second audit before merge (2026-11-11)

Three reviewers read the PR independently: placing orders and stock; order states and money; and the API, push, Celery and deploy. Each proved a finding with a probe test that failed on the PR code. A new smoke test of the production image (`deploy/smoke-test.sh`) found the deploy problems, which unit tests cannot see. Every fix below has a regression test. Of the 24 new order tests, 21 fail on the code before the fixes; the other 3 check that existing behaviour is kept.

**Production would not have worked.** Each of these was already on `main`, or became critical with this PR:

| # | Problem | Fix |
| --- | --- | --- |
| 1 | The image did not build. `collectstatic` imports the production settings, which refuse to load without the HMAC secrets, `FIREBASE_PROJECT_ID` and `CLIENT_IP_HEADER` | Build-only dummy values in the Dockerfile |
| 2 | Every Celery task in a prefork worker hung until its hard time limit. Celery swaps `sys.stdout` for a proxy that logs whatever is written to it, and our log handler wrote to that proxy, so each log line became another one, for ever. No timer, refund, push or embedding job would ever have finished | Log to `sys.__stdout__`; `CELERY_WORKER_REDIRECT_STDOUTS = False` |
| 3 | Beat crash-looped. It writes its schedule file into `/app`, which the `app` user cannot write, so no timer would ever have been scheduled | `/var/lib/shazlo`, owned by `app`, on a named volume (`--schedule`) |
| 4 | The web healthcheck always failed with 400, because `localhost` is not an allowed host and plain http is redirected. `compose up --wait` and any health-gated deploy therefore failed | The healthcheck asks as the proxy does: an allowed host, over https |

**Money and order state:**

| # | Problem | Severity | Fix |
| --- | --- | --- | --- |
| 5 | `refund.failed` was ignored. The refund stayed pending for ever, and a replacement was refused (`refund_too_large`) | high | `refund_fail`. The webhook and the send both handle a failed refund, and its amount is freed for a replacement |
| 6 | Switching `ONLINE_PAYMENTS_ENABLED` off made the webhook drop captures, and the timer then cancelled paid orders. Money was taken and never recorded | medium | The switch now stops new payments only. Webhooks, refunds and the late-capture check need only the keys; without keys, the timer leaves orders alone |
| 7 | The unpaid timer cancelled an order whose payment landed while it was asking Razorpay about other orders | medium | The payment status is checked again under the order lock (`only_if_unpaid`) |
| 8 | A repeated `order_deliver` undid an open return and told the customer it was declined | medium | Deliver moves only a shipped order (`only_from`) |
| 9 | Approving a return locked stock rows in the order the customer listed them, which deadlocked with a checkout of the same variants | medium | `stock_restock` locks every row at once, in ascending order |
| 10 | An admin could mark an online refund processed before Razorpay had it, so no money went back | low | Refused (`refund_sent_by_provider`), and the provider's id is never overwritten |
| 11 | Orders the timer must leave alone kept their place at the head of the batch and starved newer ones | low | `Order.payment_checked_at` (migration 0008): the least recently asked go first |
| 12 | The refund sweep reported failed refunds every ten minutes for ever, even after they were replaced | low | It reports pending refunds over a day old and failed refunds not yet replaced |
| 13 | Each of these gave a 500: a non-ASCII webhook signature; a refund note that is not our id, which Razorpay then retried for ever; a colour or size over 40 characters; an order over 2^31 paise; a NUL in the note or key | low | Each is refused or handled cleanly |
| 14 | A retry of an online checkout's key failed once the switch was off | low | The method's availability is checked after the key lookup |
| 15 | Only the first page (10) of a payment's refunds was read before sending one, so an earlier refund could be missed and sent twice | low | `count=100` |

**Push, Celery and the API:**

| # | Problem | Fix |
| --- | --- | --- |
| 16 | A push still retrying for person A went to person B after B signed in on the same phone | The phone must still belong to the customer |
| 17 | A redelivered task pushed the same news twice | Sent pushes are remembered for a day |
| 18 | Any 404, or `SENDER_ID_MISMATCH`, from FCM deleted the phone, so a wrong project id would delete everyone's | Only `UNREGISTERED` means the phone is gone |
| 19 | After a 401, every retry reused the refused access token | The token is dropped, so the retry fetches a new one |
| 20 | `orders.E002` accepted a key file that does not exist, after which every push failed without a retry | The file must exist |
| 21 | `paymentDueAt` disappeared after a failed attempt, although the timer still cancels at that time | It is shown while the order is placed and its payment is pending or failed |
| 22 | The test settings did not switch the paid services off, so `USE_MODAL=true` in `.env` made `make test` call the live service | They are pinned off in `config/django/test.py` |
| 23 | The unpaid timer runs every minute but can take five, so runs overlapped. A worker outage left a backlog, and a retry waiting close to an hour could run twice | A lock, `expires` on every beat entry, and a `visibility_timeout` of 2 h |
| 24 | The Postman runner passed a request that failed with a server error, passed assertions the stand-in did not implement, and hid pre-request failures | All three now fail the run |
| 25 | The Postman feed check failed about one run in three, because it liked whichever product led a random cold-start batch | It likes a kurta and dislikes something else |

**Performance:**

- The checkout writes all its reservations in one statement.
- A retried `orderPlace` finds the swipes already recorded in one query. Before, it did work per item: 88 queries for ten lines.
- Six indexes that repeated the foreign-key indexes are dropped (migration 0009).
- Checkout and payment start lock the person with `FOR NO KEY UPDATE`, so a swipe from another device is not blocked.
- The order history is read in the order it happened.

**Dependencies:** `uv audit` found known vulnerabilities in `certifi`, `graphql-core`, `pyasn1` and `virtualenv`. They are upgraded in `uv.lock`.

**CI** (`.github/workflows/core-ci.yml`) now has:

- action versions pinned to commits;
- a dependency audit, run on PRs that change the lock, on `main` and weekly;
- a breaking-change check of `schema.graphql` against the base branch (the README said CI did this, but it did not);
- a round trip of the PR's migrations on the base branch's schema with demo data in it, and back;
- the production image build and its smoke test;
- test reports kept for 14 days;
- a weekly run.

Dependabot covers uv, the Dockerfile and the actions. CodeQL, which the vendor portal runs, is not available here: this repository is private without GitHub Advanced Security. Ruff's `S` rules already cover the Python security lint.

**Not fixed, needs a decision:**

- **Account deletion leaves the name, phone and address on orders.** The model comment and `docs/04b-database-notes.md` section 6 say these are blanked and that a `customer.deleted` event goes out. Blanking an order that is still on its way would lose its delivery address, so live orders need a rule first (cancel them, or blank once delivered). The retention period also needs counsel.
- If Razorpay is down when an online checkout starts, the orders are cancelled and the cart is already empty. A retry with the same key returns the cancelled orders. Online payment is off, so this waits for the Razorpay test-mode run.
- The `orders.E00x` and `catalog.E00x` checks stop `manage.py` commands, so they stop `migrate` in the deploy. They do not stop gunicorn or Celery on their own.
- `seed_demo_catalog --reset` with live demo orders leaves their reservations unreleasable. This affects demo data only.
- Phase 6 must pass `vendor_id` to every vendor action, because `None` skips the ownership check. It must also scope `stock_set` to the vendor.
