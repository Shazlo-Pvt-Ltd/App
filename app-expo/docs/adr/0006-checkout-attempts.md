# 0006: Checkout attempts (two-step, server-bound)

- Status: accepted (architecture revision 3.4, 2026-11-15); depends on Core change B21
- See: `../architecture.md` section 11

## Context

Core's `orderPlace` places whatever the cart holds **when the request executes**, and stores
nothing when it fails (`shazlo-server/shazlo/orders/checkout.py`, read 2026-11-15). As a result:
- a delayed request can order a cart that changed after the person confirmed;
- a request the app treated as failed or abandoned can still commit later.

No client-side rule can prevent either.

## Decision

The app uses **B21**, a Core change that does not exist yet, and never calls `orderPlace`.

- **`checkoutStart(input, idempotencyKey)`** stores a server-side snapshot and returns the quote.
  - The same key with the same intent returns the same attempt.
  - A different intent raises `idempotency_conflict` with `extra.attemptId`.
  - It supersedes any other open attempt.
- **`checkoutConfirm(attemptId)`** commits **only** that snapshot.
  - It compares the cart, prices, vendor state, serviceability and stock exactly, under the
    user, attempt, cart and stock locks.
  - Any failure is persisted as terminal before the error is returned (`attempt_closed`, with
    the stored status and reason).
- **`checkoutCancel(attemptId)`** is the fence. It returns the terminal state, or the committed
  orders.
- **Lookups:** `checkoutAttempt(id)` and `checkoutAttemptByKey(key)`.
- **Statuses:** `open`, `committed`, `rejected`, `cancelled`, `expired`, plus a reason.
  Supersession is `cancelled` with reason `superseded`.
- **Client storage:** the client stores a pointer only (`startKey`, `attemptId`, `phase`,
  `updatedAt`). Core's state wins every reconciliation.
- **When confirm is resent:** automatically, only when Core reports `open` after a confirm.
- **Resolving `idempotency_conflict`:** cancel the named attempt first.
- **New keys:** a new key only after a terminal outcome.

## Consequences

- No order of an unconfirmed cart.
- No revival of failed or cancelled attempts.
- No duplicate order after a lost response.
- The person always sees server-computed totals.
- Costs: one extra round trip, and a new Core table and API. P4's device gate is blocked until
  B21 is merged.

## Rejected

- Client-only key-reuse rules on `orderPlace`: they cannot bind the confirmed cart.
- A lookup by key alone (old B18): "not yet" is not final.
- Pinning key-lookup-first alone (B20): it does not cover a delayed first execution.
- A cart version counter alone: it binds no address, method or prices, and keeps no terminal record.
