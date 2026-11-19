# Phase 6: Service contract, plan and checkpoints

Written 2026-11-12. Applies to `shazlo-server/`. Branch `core/phase-6-service-contract`, from `main` after PR 67 (Phase 5). **Starts after PR 68 (real embeddings) merges**, because both add a catalog migration.

## 1. What Phase 6 delivers

Core and the vendor-admin service (built by teammates) can talk to each other securely and without losing messages:

- **Vendor-admin to Core, commands:** confirm, ship, cancel, deliver, payment collected, delivery details, refund, return decision, set stock (one and bulk), versions, resend.
- **Both ways, events:** vendor-admin sends `product.*`, `vendor.status_changed`, `vendor.commission_changed`; Core sends `order.placed`, `order.status_changed`, `payment.captured`, `payment.refunded`, `order.confirmation_overdue`, `customer.deleted`.
- **The contract as files** in `contracts/`, with tests in both directions.
- **`/internal/*` hidden** from the public address.

Spec: `docs/05-api-design.md` sections 8 and 9, `docs/architecture.md` sections 5, 7.2, 7.6 and 10, `docs/04-database-design.md`, and the handoff table in `docs/phase-5-report.md`. Not in this phase: the vendor-admin service itself, and Razorpay or push against real accounts.

## 2. How we work

One draft pull request, one commit per checkpoint, **stop after each commit for review**. Every commit is green (ruff, mypy, import-linter, `check`, `makemigrations --check`, schema export, tests). Every new protection is broken on purpose to prove a test catches it, and the results go in the report. Nothing is pushed or merged unless asked.

## 3. Facts found before planning (code checked on 2026-11-12)

- **`contracts/` did not exist.** Core drafts it from section 8. It is a proposal the teammates must confirm.
- **Services the commands call already exist** (`orders/transitions.py`, `returns.py`, `payments.py`, `refunds.py`, `inventory.py`). `order_move` already returns an order unchanged when it is already in the target status, and answers `not_found` for another vendor's order.
- **Real error codes differ from the design doc:** stock uses `stale_version` and `below_reserved` (the doc says `version_conflict`, `stock_below_reserved`). Ninja answers every business error with 400, including rate limits.
- **`refund_issue` is not safe to repeat** (each call makes a new pending refund), so refunds need an idempotency key.
- **The events Core writes lack fields the spec requires:** `from_status`, `to_status`, `reason`, `occurred_at` on `order.status_changed`; `order_ids` and `occurred_at` on payment events; `due_at` on `order.confirmation_overdue`. `customer.deleted` is never written.
- **Deleting an account does not blank the customer's name, phone and address on their orders**, though a model comment says it does.
- **No `IdempotencyKey` and no vendor table exist.** `OutboxEvent` has no next-attempt time and no failed state. Caddy does not hide `/internal/*`.

## 4. Decisions

Confirmed by you on 2026-11-12: PR 68 merges first; one commit per checkpoint with a pause; **Core keeps its own vendor table**.

My defaults (change any with one line):

| # | Question | Default |
| --- | --- | --- |
| 1 | Where internal routes live | `shazlo/api/internal/` (top layer), a separate Ninja API at `/internal/v1` |
| 2 | Signing | `HMAC_SHA256(secret, timestamp + "." + raw body)`, 60 s window both ways, constant-time compare, empty secret always refuses, `X-Service` must be `vendor` inbound |
| 3 | Rate limit | 600 per minute per direction, counted only **after** the signature verifies, so forged traffic cannot use up the real sender's budget |
| 4 | Error to HTTP status | 400 validation, 401 `unauthenticated`, 403 `forbidden`, 404 `not_found`, 409 state conflicts, 429 `rate_limited` with `Retry-After` |
| 5 | Idempotency | `IdempotencyKey(scope, key, request_hash, response)`; same key and body returns the first answer; same key, different body is 409; required on bulk stock, payment collected and refund |
| 6 | Vendor state | `VendorState(vendor_id, status, commission_bps, version)`; no row means approved; any other status hides the vendor's items and refuses cart lines, orders and confirmation (`vendor_not_approved`) |
| 7 | Publisher | Beat every 60 s; claims rows with `SKIP LOCKED`; oldest pending row per order first (so `order.placed` always precedes later changes); backoff 1 min, 5 min, 30 min, 2 h, 12 h, then `failed` and an error log; no row lock held during the network call |
| 8 | `customer.deleted` | A sweep (not a call from `auth`, which sits below `orders`): blanks personal order fields and writes the event |
| 9 | Hiding `/internal/*` | Caddy answers 404 on the public domain; vendor-admin reaches Core on the Docker network |
| 10 | New dependency | `jsonschema` (dev) to check payloads against `contracts/` |

## 5. Checkpoints

| # | Commit | Contents | You review |
| --- | --- | --- | --- |
| 0 | Plan | This document; stray dependency line reverted | The plan and the defaults |
| 1 | Contract and signing | `contracts/` rewritten to match Core's real codes; pure signing module (the signature covers the method, path, query, body hash, sender, actor, idempotency key and a one-time nonce, which Core remembers in redis-state and refuses a second time) with a worked example as a test; optional previous secret for rotation; internal API shell, auth, error mapping, rate limit; contract self-test | Contract shapes, security of the check |
| 2 | Inbound events | `POST /internal/v1/events`; `VendorState` and the `vendor.*` events; `vendor_not_approved` in feed, cart, checkout, confirm | Event rules |
| 3 | Commands | Every command in section 8.2; `IdempotencyKey` and cleanup; `X-Actor`; delivery details; versions; resend | Transitions over HTTP |
| 4 | Outbox publisher | Outbox migration; vendor-admin client; publisher with ordering, claim and backoff; emitter fixes; `customer.deleted` | Delivery guarantees |
| 5 | Close-out | Stub vendor-admin and two-way end-to-end test; Caddy rule; docs; `docs/phase-6-report.md`; final verification | Everything |

## 6. Risks

- **The contract is drafted here, not agreed.** It is one folder, every payload is tested against it, and the report lists what the teammates must confirm.
- **Signing mistakes are security bugs.** The check is a small pure function with golden vectors, and each branch is broken on purpose.
- **The publisher can send twice after a crash.** The receiver dedupes by `event_id` (the contract says so), and the claim is a lock, not a flag.
- **Not tested against the real vendor-admin service,** which does not exist yet. The report will say so.
