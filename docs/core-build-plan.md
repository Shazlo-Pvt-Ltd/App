# Core build and migration plan

| | |
| --- | --- |
| Status | Draft v1.0, approved plan |
| Date | 2026-10-20, authentication sections updated 2026-10-25 for Firebase (ADR 0009), progress and "Still to build" updated 2026-12-10 |
| Window | About one month: Oct 21 to Nov 20, then app migration and cutover |
| Companion documents | `architecture.md`, `04-database-design.md`, `04b-database-notes.md`, `05-api-design.md` |

## Context
The architecture is settled (`docs/architecture.md`): **Core (Django, `shazlo-server`)** owns identity, discovery and commerce; a separate **vendor-admin service (FastAPI)** is built by teammates in parallel. The user dropped the Oct 30 constraint: about **one month (Oct 21 to Nov 20)**, going all in on the refactor, accelerated by AI, with the **app migrated after** the backend is built. This plan turns the architecture into ordered tasks, a data-migration plan from the old backend, an app-migration plan, and a safe way of working.

## Decisions confirmed
- Work happens in the worktree `D:\shazloapp\shaz-core` on branch `refactor/shazlo-server`, with short slice branches merged into it by pull request. `main` (production) is never touched until the end.
- **Live users:** run old and new backends side by side; the new app release uses the new backend; migrate data once at a planned cutover; retire the old backend after old app versions fade.
- **Vendor-admin and portal:** teammates, in parallel. Core builds against the `contracts/` folder and a stub vendor-admin until theirs exists.
- **Prod data:** real users, no real orders (orders are test rows or none). Plan includes a read-only discovery step to confirm counts.
- App API after migration: **GraphQL** (scaffold's choice); the old REST app keeps working on the old backend meanwhile.
- Tools installed: `uv`, Python 3.13.16; scaffold boots; 3 smoke tests, lint and mypy are green; local DB `shazlo_core` exists. **Docker is not running** and the local Postgres 17 has **no pgvector**, so Phase 2 needs the compose Postgres (pgvector image).

## Facts that shape the plan (from the audits)
- **Scaffold is ~1,260 lines, mostly config.** Real code: `core` (health, base model, errors, Redis clients, structlog/OTel, request-id middleware), `users` User model (UUID pk, AbstractUser only) and its migration, 3 smoke tests, deploy and config files. **Everything else is a docstring stub.**
- **GraphQL schema has one field** (`serverVersion`), no mutations, no auth context, no persisted-query code. Depth and alias limits exist. Introspection is not disabled in production.
- **Conflicts to remove:** `shazlo/vendors` module and its Ninja routes, the Pinecone integration, pinecone-local in compose, Pinecone env and deps. **Missing:** pgvector dependency, all domain tables, HMAC internal API, outbox/inbox, DB roles, `/internal/*` 404 in Caddy.
- **No CI at all** (no `.github`), no import-linter, no coverage, mypy not strict or in pre-commit, no `check --deploy`.
- **Old backend:** ~40 function-view routes under `/v1`, **no tokens** (client sends `user_id`), passwords hashed with Django `make_password` (irrelevant now: there are no real users, so nothing is carried over and Core has no passwords, ADR 0009), `DEBUG=True`, CORS open. Data quirks: text prices, `like_status` mixed (`True/False/"1.5"/"2"`), JSON columns (`embedding`, `preference_vector`, `seen_items`, `images`, `Cart.items`), phone possibly in `email`, `Order` has no quantities, `Brand` stores plaintext bank details, `ItemVariant.__str__` references a removed field. No management commands (items load from CSV upload views).
- **App:** ~20 files and ~28 `fetch` call sites against `${API_BASE_URL}/v1/...`, no shared HTTP client, no token usage, hard-coded `https://api.shazlo.store` in `AuthScreenProfile.jsx` (locally fixed, uncommitted). Auth screens, swipe screens, closets, cart/payment all call the API inline.

## Working agreement (how to work cleanly)
1. One slice = one short branch off `refactor/shazlo-server` (for example `core/auth`), one pull request back into it. Merge only when CI is green.
2. Every PR: tests, `schema.graphql` re-exported, docs updated when behaviour changes, migrations included and `makemigrations --check` clean.
3. **Tests first for money, stock and auth;** AI drafts boilerplate, a human reviews every line of those modules. Concurrency and permission tests are mandatory.
4. Build pure logic (taste, slate, state machines, commission, price/stock maths) before wiring it, with golden tests.
5. Parallelise only modules that do not touch (for example feed maths and closets).
6. Keep the contract (`contracts/`, pinned copy in Core) in sync with the vendor-admin team from week 1.

## Progress

| Phase | Status | Notes |
| --- | --- | --- |
| 0. Foundation | **Done locally, 2026-10-22** | 0.1 pgvector compose (by hand), 0.2 vendors and Pinecone removed, 0.3 CI workflow (runs on GitHub once pushed), 0.4 import-linter plus mypy in pre-commit, 0.5 test foundation, 0.6 settings hardening. 10 tests, ruff, mypy, import-linter and the schema-drift check all green locally. Remaining gate: CI green on a pull request after the first push |
| 1. Identity and auth | **Done, on main (#63), 2026-10-28 (on Firebase, ADR 0009)** | Firebase ID token verifier with a cached key set, Redis revocation marker and identity cache, `startSession`, `completeSignUp`, `accountDelete`, devices, addresses, rate limits. About 400 tests, ruff, mypy, import-linter and the schema-drift check green. Open: Firebase console setup, Android end-to-end test with a test phone number, Identity Platform before launch |
| 2. Catalog and embeddings | **Done, on main (#64)** | 2.1, 2.3, 2.4 done: models, filtered selectors, `product` query, public preview, inbox events, embedding job. 2.2: `manage.py import_legacy_items` is built and waits for a copy of the old database |
| 3. Feed | **Done, on main (#64)** | 3.1 to 3.4 done: pure taste and mix, swipe events and clusters, feed query on pgvector, benchmark with a recorded baseline (`docs/feed-baseline.md`) |
| 4. Closets, cart | **Done, on main (#66)** | Closets, invites, public preview, cart under a row lock, `closetAddToCart`, a demo seed command and Postman requests |
| 5. Commerce | **Done, on main (#67), 2026-11-11** | Stock and reservations, `orderPlace` in one transaction with idempotency, cancel, returns, timers, cash and UPI payments, refunds, Razorpay behind a switch (not run against a real account), push notifications (not run against a real Firebase project). See `docs/phase-5-report.md` for the numbers, the assumptions and what is unverified. Real embeddings followed in #68 and #78 (2026-11-12): the client matches the live CLIP service, with a sweep and a start-up guard |
| 6. Service contract | **Built; not yet tried against the real vendor-admin service** | Signed internal API, inbound events, commands, idempotency keys, and the Caddy rule that answers 404 for `/internal/*`. The inbound publishing contract was later replaced by the vendor portal's (ADR 0010, #104). The outbox publisher, the vendor-admin client and `customer.deleted` followed. A stand-in for the vendor-admin service (`contracts/stub/`) and Core run against each other in Core's tests; `check_receiver.py` there is ready to run against the real service. Open: that run, and the phase report; see `docs/phase-6-plan.md` |
| App MVP items (B-codes) | **Done, on main, 2026-12-10** | The items the app's final designs need (codes from the app's backend dependency register, section 18 of `app-expo/docs/architecture.md` on the `app/architecture-freeze` branch, not yet on `main`): B26 and part of B1 (#102), the rest of B1 (`paymentMethods`, `onlinePaymentsEnabled`, 2026-12-14); B4, B3, B2, B28 (#103); the portal's publishing contract (#104); B25, B11, B24 (#105); B27 (#106); B29, B30 (#107); B21 (#108); B7a, B22 and an admin login limit (#109); checkout attempts' data retention (#112); B8 persisted queries (#116, ADR 0011); `closetRename` and `closetDelete` (2026-12-17, not in the designs, which show only a "More options" stub on a closet). Each PR description lists its checks, deliberate breaks and deploy notes |

Deviations from the plan: MinIO was dropped from the local compose (its community image is no longer published); `.pre-commit-config.yaml` moved to the monorepo root with hooks scoped to `shazlo-server/`; the `/internal/*` Caddy rule moved to Phase 6 with the internal API.

## Still to build (as of 2026-12-10)

**Blocks the app**
- **M0, finish Phase 6:** the outbox publisher (orders already write `OutboxEvent` rows, but nothing sends them), a vendor-admin client, sending `customer.deleted` (its schema is in `contracts/events/`), blanking the orders' copy of the address when an account is deleted, the stub end-to-end test and the phase report.
- **B23, ratings and reviews** (`docs/b23-reviews-plan.md`): checkpoint 1, reviews without photos (the `reviews` app, moderation in the Django admin, `Product.rating`, `productReviews`, `myReview`, `reviewSubmit`), merged in #122. Checkpoint 2, review photos on a private R2 bucket, built 2026-12-15 and not yet run against a real bucket. The designs have no screen for writing a review yet.
- **R2:** the client (`shazlo/integrations/r2.py`) is built with B23 checkpoint 2, but has not run against a real bucket. The project owner creates the private buckets (staging and production) and a token scoped to each in Cloudflare; then one real run on staging (upload, submit, approve, view, sweep). The nightly database backups (open question Q36) will need a bucket of their own.

**Later or conditional**
- **B7b, enforce App Check:** only once the monitor (`app_check.requests`) shows at least 99% valid tokens over 7 days. Needs task 1.7's App Check setup and the app sending the header first.
- **B9:** let a guest with an old sign-in delete their account, only if the app's sign-in phase shows it is needed.
- **Feed:** embed a real catalog end to end against the live CLIP service; tune the action weights and learning rate on recorded swipes; cache the catalog's average embedding (each swipe scans the catalog today, `docs/feed-baseline.md`); the Redis feed queues and trending in `feed/store.py` and `feed/tasks.py` (stubs) when the catalog grows.
- **Legacy data:** run `import_legacy_items` (task 2.2) and the old backend's `export_brands` (task D.4) on a copy of the old database; `import_legacy_items --dry-run` is the discovery report for items (see "Data migration plan").
- **Phase 7:** load test (`loadtest/auth_load.py` sends query text, which production now refuses), staging deploy, backup and restore rehearsal, runbooks, and one agreed deploy order (`docs/architecture.md` says `up -d` then `migrate`; `shazlo-server/README.md` says `migrate` then `up -d`).

**Smaller follow-ups found in review**
- `feedFilterOptions` is not cached.
- `checkoutAttempt` and `checkoutAttemptByKey` have no rate limit.
- A `checkoutConfirm` already running when the account is deleted can still place orders.
- The address label (B27) is not copied into orders; product decision pending.

**Outside Core:** the app side of B8 (sending operation ids, copying each release's manifest into Core before publishing). The Expo app's preview and production builds send ids since 2026-12-22; copying each release's list into Core stays a release step (`app-expo/docs/architecture.md`, section 20). Local development still sends text. Also the website's `/p/` and `/c/` pages and `assetlinks.json` (B30), the vendor portal sending `vendor.commission_changed`, brand profiles and size charts (until then no vendor product can be bought), and task 1.7 (Firebase console).

## Task plan (Core, in order)

### Phase 0: Foundation (Oct 21 to 23)
| ID | Task | Done when |
| --- | --- | --- |
| 0.1 | Start Docker; compose Postgres becomes `pgvector/pgvector:pg17` on port 5433; drop pinecone-local | `make up` brings up Postgres, two Redis, MinIO |
| 0.2 | Remove `vendors` module, Ninja vendor routes, Pinecone code, deps, env and settings; add `pgvector` dependency; keep Ninja only for webhooks, public and internal routes | `manage.py check` clean; no "vendor" or "pinecone" in core code |
| 0.3 | CI workflow `.github/workflows/ci.yml`: uv sync, ruff, mypy, `makemigrations --check`, `check --deploy`, pytest with a pgvector Postgres service, GraphQL schema drift check | CI green on a PR |
| 0.4 | import-linter contracts for the module layers (`users`, `auth`, `catalog`, `feed`, `closets`, `orders`, `integrations`, `core`) and mypy in pre-commit | A deliberate bad import fails CI |
| 0.5 | Test foundation: `conftest.py`, factory-boy factories, authenticated GraphQL client fixture, fixed depth-limit test | Fixtures used by later phases |
| 0.6 | Settings: JWT with audience `core` and key id (replaced by Firebase settings in Phase 1), HMAC secrets per direction, DB roles (`core_app`, `core_migrate`), disable introspection and GraphiQL in production, async-safe auth middleware | Settings tests pass |

### Phase 1: Identity and auth (Oct 24 to 28), built on Firebase (ADR 0009)
| ID | Task | Done when |
| --- | --- | --- |
| 1.1 | User model: `phone` (E.164, unique where set), `is_guest`, `external_auth_id` (the Firebase uid, unique where set); `UserProfile`, `Address`, `Device`, `Consent` tables; migrations | Migrations apply on a clean DB; the provider-id lookup uses its index (**done**) |
| 1.2 | Firebase ID token verifier: RS256 only, issuer, audience, expiry, sign-in time, allow-listed sign-in methods; public keys cached and refreshed ahead of expiry, one fetch at a time, spaced re-fetches, stale limit, fail closed | Verifier and key-cache tests with no network (**done**) |
| 1.3 | Request path: revocation marker and identity cache in Redis, Postgres only on a miss, one check per request even for concurrent fields, async permission classes; sensitive calls fail closed when Redis is down | Unauthenticated calls to protected fields fail; a cache hit makes no Postgres lookup for authentication (**done**) |
| 1.4 | GraphQL: `me`, `startSession`, `completeSignUp`, `accountDelete`, `deviceRegister`, `deviceUnregister`, address CRUD, `publicConfig` (sign-in methods) and `serviceability` (table of serviceable pincodes, loaded from the Ahmedabad list) | Schema exported; CI drift check green (**done**) |
| 1.5 | Rate limits (Redis) on `startSession`, `completeSignUp`, `accountDelete`; production refuses to start without `CLIENT_IP_HEADER` | Limit tests (**done**) |
| 1.6 | Security tests: wrong audience, issuer and algorithm, expired token and stale sign-in, revoked token, someone else's object returns 404, a guest becomes a customer only by the signed-in guest, phone and email only from the token, account deletion locks the old token out at once | All pass; each protection broken on purpose and the tests failed (**done**) |
| 1.7 | Firebase console setup (enable Anonymous, Google and Email/Password; password policy in Require mode with minimum length 8; keep the Phone provider **disabled** until phone sign-in is wanted; App Check, billing alert, service account), Android end-to-end test (guest, Google, email and password with verification and re-authentication, returning user, delete account), origin locked to Cloudflare; Identity Platform before launch only if phone is turned on | **Open (owner: project owner)** |

### Phase 2: Catalog and embeddings (Oct 28 to Nov 1)
| ID | Task | Done when |
| --- | --- | --- |
| 2.1 | Models `CatalogItem`, `ProductEmbedding` with `CREATE EXTENSION vector` and an HNSW cosine index | Migration applies on the pgvector image |
| 2.2 | `import_legacy_items` command: parse text prices to paise, `images` JSON, gender empty string becomes women, `embedding` JSON becomes `vector(512)` (skip bad lengths) | Reconciliation counts match the old DB copy. **Command built 2026-12-24** and rehearsed on a database made with the old backend's migrations and scrapes; not yet run on a copy of the real one |
| 2.3 | Selectors with filters (price, fabric, category, gender, brand); `product` query; public product preview REST | Tests with seeded items |
| 2.4 | Minimal inbox and `product.published/updated/unpublished` handler fed by sample events from `contracts/`; embedding job (Modal client, Celery task, retries) | A sample event makes an item feed-eligible |
| 2.5 | Real embeddings in production (branch `core/real-embeddings`): client matches the live service's contract; stand-in vectors labelled `stand-in`; sweep `embed_missing_products` every 5 minutes; `manage.py embed_missing`; production refuses to start without the real model | Live test against the service passes; sweep and guard mutation-checked |

**Embeddings, as built (2.5).** The service is a CLIP model on Modal (512 numbers, already unit length, the same every time for the same photo). Its request and answer shapes are recorded at the top of `shazlo/integrations/modal.py`: the photo URL goes in the query string, failures come back as HTTP 200 and `[{"error": ...}, code]`, and the first call after a quiet period takes about 10 seconds. A vector is labelled with the model that made it (`clip-v1`, or `stand-in` when `USE_MODAL` is off), so vectors from the stand-in are found and redone once the real service is on. The publish event queues the embedding; the sweep finds what that missed (no embedding, or a stand-in's), waits 10 minutes before touching a product, handles at most 100 per run, leaves a product whose job is queued or still retrying alone for 3 hours (`embedding_queued_at`), and leaves a product the job gave up on alone for 24 hours, then tries it again (also one still shown on an older photo's vector, so a new photo whose job failed is not left out for good). A second job for the same photo and model does not call the service again. Only 400, 414, 422 and "cannot identify image" blame the photo; any other error (401, 403 and 404 included, which mean a missing key or a wrong `MODAL_EMBED_URL`, and answers that break the contract) is retried. Answers are read with a 64 KB cap, uncompressed, and a vector must be 512 finite numbers of length 1. The checks also refuse a malformed or plain-http `MODAL_EMBED_URL` outside DEBUG (catalog.E003, E004) and a `MODAL_TOKEN` a header cannot carry (E005). `EMBEDDINGS_REQUIRE_REAL_MODEL` (true in production) makes `manage.py`, and so the deploy's `migrate`, refuse to run with `USE_MODAL` off; gunicorn and Celery do not run Django's checks themselves, so a restart without a deploy is not stopped. `MODAL_LIVE_URL=<service> uv run pytest shazlo/catalog/tests/test_modal_live.py` runs the tests that call the real service. Still open: the service has no key (the client sends one when `MODAL_TOKEN` is set), and whether similar products really land near each other is checked only on a few photos, not on the catalog.

### Phase 3: Feed (Nov 1 to 6)
| ID | Task | Done when |
| --- | --- | --- |
| 3.1 | Pure `taste.py`, `mix.py`, slate builder, golden tests | Deterministic outputs |
| 3.2 | `SwipeEvent`, `UserTasteCluster`, reward events; `swipeRecord` and batch, idempotent on `clientEventId` | Duplicate events ignored |
| 3.3 | Feed query: pgvector cosine, filters, seen exclusion from swipe events, 7 plus 3 slate, cold start, explanation | Two users get different slates |
| 3.4 | Offline evaluation script and a latency benchmark | Recorded baseline p95 |

### Phase 4: Closets, cart, addresses (Nov 6 to 8)
Models, services, GraphQL, revocable invite tokens, public closet preview, parity tests against old behaviour on seeded data.

| ID | Task | Status |
| --- | --- | --- |
| 4.1 | Closet models (closet, member, item, invite with hashed token), services and selectors, GraphQL (`closets`, `closet`, create, add and remove item, invite, revoke, join, leave) | **Done** |
| 4.2 | Public closet preview by invite token, `GET /api/v1/public/closet-invites/{token}` | **Done** (the old closet-id link from `06-mvp-slice-and-migration.md` is not added; decision open) |
| 4.3 | Cart models and services under a row lock, `cart`, `cartAdd`, `cartSetQuantity`, `cartRemove`, server-side totals | **Done** (includes a threaded concurrency test) |
| 4.4 | `closetAddToCart`, in `shazlo.api` because closets and orders are sibling layers | **Done** |
| 4.5 | Addresses | Already built in Phase 1 (1.4) |
| 4.6 | Parity tests on seeded old data | **Skipped with 2.2**: no legacy closet or cart data is imported |

Known gaps: carts of deleted users are not cleaned up (closets are passed on or deleted, `shazlo/closets/tasks.py`).

### Phase 5: Commerce (Nov 8 to 15)
Built on branch `core/phase-5-commerce` (draft PR #67), one reviewed commit per checkpoint: see `docs/phase-5-plan.md` and `docs/phase-5-report.md`. All five tasks are done locally; 5.4 and 5.5 are tested against fakes only.

| ID | Task | Done when |
| --- | --- | --- |
| 5.1 | `Inventory`, `StockReservation`; pure order state machine; `Order`, `OrderItem`, `OrderStatusEvent` with paise money, commission and price-version snapshot | State machine tests |
| 5.2 | `orderPlace`: one transaction (lock rows in id order, reserve stock, create one order per vendor, outbox rows), idempotent | **Concurrency test: two buyers cannot both get the last unit** |
| 5.3 | `orderCancel`, return request, order queries; timers (Celery beat): reminder, auto-cancel, expire reservations, unpaid timeout | Timer tests with frozen time |
| 5.4 | Payments: cash and UPI on delivery; Razorpay client (create order, signed webhook, refund) behind `online_payments_enabled`; webhook idempotent | Webhook replay test; switch off by default |
| 5.5 | Customer push notifications via a Celery task after commit | Task retries on failure |

### Phase 6: Service contract (draft in week 1, implement Nov 12 to 16)
`OutboxEvent`, `InboxEvent`, `IdempotencyKey`; publisher on Celery beat; HMAC middleware and `/internal/v1` endpoints (confirm, ship, cancel, deliver, payment-collected, refund, set stock, versions, resend, events); Caddy returns 404 for `/internal/*`; contract tests against a stub vendor-admin built from `contracts/` and against the teammates' real service once ready.

### Phase 7: Hardening and staging (Nov 16 to 20)
Metrics and traces wired; k6 or locust load test for feed and checkout; `check --deploy` clean; prod compose fixes (migrate job, resource limits, pinned images); staging deploy; backup and restore rehearsal; runbooks.

## Data migration plan (old DB to `shazlo_core`)
- **Approach:** idempotent commands (`manage.py import_legacy_items` is the only one so far) that read a **read-only copy** of the old database (separate DB alias or restored dump), never the live DB. Each run reconciles counts and logs rejects.
- **Discovery first (Phase 2 start):** read-only counts and data-quality report on a copy: users (guests vs signed up), phone-in-email rows, bad vector lengths, duplicate emails, action value distribution, empty carts.
- **Mapping** (`docs/04b-database-notes.md` section 4): **users are not imported** (the old database holds only test accounts, and sign-in is Firebase, so there is no password or phone to carry over); addresses; scraped items to `catalog_items` + embeddings; `Action` to `swipe_events` (`True` to like, `False` to dislike, `"2"` to cart, `"1.5"` to save); closets with members and items; carts to `cart_items` (default variant); old orders archived (none to migrate); `Brand` exported as JSON/CSV for the vendor-admin team, `python manage.py export_brands` in `backend/backend` (no passwords, no bank fields).
- **Rehearsals:** two full dry runs on copies; each ends with a reconciliation report (row counts, sampled field checksums, swipe and closet counts per user).
- **Cutover (after the app is ready):** announce a short window; freeze writes on the old backend; final delta import; switch the new app release to the new API; keep the old backend serving old app versions; rollback = point traffic back, since the old DB is untouched.
- **Sunset:** retire the old backend when old-version traffic falls below an agreed threshold or a minimum-version check forces updates.

## App migration plan (after the backend is stable, from about Nov 14)
1. **A0 foundation:** one GraphQL client (graphql-request on the existing TanStack Query hooks), types generated from `schema.graphql`, token store (refresh and rotate), base URL from build config, remove hard-coded URLs.
2. **A1 auth:** Firebase sign-in on the phone (anonymous start, Google, email and password with the verification email, token refresh and password re-authentication; phone OTP only if switched on later), `startSession`, `completeSignUp`, logout, account delete.
3. **A2 feed and swipes:** feed query, `swipeRecord`, filters, no vectors on the device.
4. **A3 closets and liked items:** closets, invites, share preview, liked list.
5. **A4 cart, addresses, orders, payment:** order screens, stock errors per line, payment methods from `publicConfig`; reconnect Razorpay only when the switch is on.
6. **A5 release:** new app version with a minimum-version check, internal testing then staged rollout, bump `versionCode` above the live 25. Each step is testable on the phone with the existing local setup (Metro, `adb reverse`, new backend on port 8001).

## Calendar
| Dates | Milestone |
| --- | --- |
| Oct 21 to 23 | Foundation: CI green, scaffold clean, pgvector up. Contract draft sent to teammates |
| Oct 24 to Nov 1 | Auth done; catalog and importer done; discovery report |
| Nov 1 to 8 | Feed, closets, cart, addresses |
| Nov 8 to 16 | Commerce, outbox/inbox, internal API |
| Nov 14 to 20 | Hardening, staging, rehearsals; app API client and auth screens start |
| Nov 18 to 20 | Buffer. App migration continues about 1 to 2 weeks after, then cutover |

## Risks and mitigations
| Risk | Mitigation |
| --- | --- |
| Review and integration become the bottleneck as AI writes fast | Small PRs; mandatory human review for auth, money and stock; contract tests |
| Vendor-admin team late | Stub built from `contracts/`; Core feeds itself with imported items and sample events |
| Data surprises in prod | Discovery step and two rehearsals before cutover |
| Old app versions linger | Run both backends; minimum-version check as the last resort |
| Pgvector not available locally | Compose Postgres image; documented in the README |
| Scope creep in the scaffold | Remove vendors, Pinecone and anything not in `architecture.md` first |

## Verification
- **Per phase:** the "done when" column, enforced by CI (ruff, mypy, import-linter, migration drift, schema drift, tests on pgvector Postgres).
- **Commerce gate:** concurrency test for the last unit, webhook replay, idempotency-key test.
- **Contract gate:** Core and the vendor-admin service both pass the event and command schemas in `contracts/`.
- **Migration gate:** reconciliation report from each rehearsal. No user data is imported, so there is no login check.
- **End to end:** place, confirm, ship, deliver and refund across both services on staging, and a phone run of the migrated app against staging.

## First actions (next 48 hours)
1. Write this plan into `docs/core-build-plan.md` (with a PDF) on a docs branch in `shaz-core` (done).
2. Start Docker; switch compose to the pgvector image.
3. Phase 0 tasks 0.2, 0.3, 0.4 as three small PRs into `refactor/shazlo-server`.
4. Send the contract draft (`contracts/` internal API and event schemas) to the vendor-admin teammates.
5. Run the read-only data-discovery report on a copy of the production database.
