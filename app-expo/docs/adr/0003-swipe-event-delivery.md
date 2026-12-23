# 0003: Swipe event delivery

- Status: accepted (architecture revision 3.4, 2026-11-15); depends on Core change B3
- See: `../architecture.md` section 12

## Context

Swipes are the core interaction, and they are user data: likes become the Liked list.

Core today (`swipeRecordBatch: Boolean!`):
- commits events one by one;
- fails a whole batch on one invalid event without saying which;
- silently skips unknown or hidden products.

The client therefore cannot tell what happened to each event.

## Decision

- **A SQLite outbox** (`swipe_events` in the per-user database). Each event is inserted in one
  synchronous transaction before the next card is active.
- **States:**
  - open: `pending`, `in_flight`, `retryable`;
  - final: `recorded`, `skipped`, `rejected`.
- **B3 (Core, required before the MVP release)** returns a result per event:
  - `RECORDED` and `DUPLICATE` become `recorded`;
  - `SKIPPED` becomes `skipped`;
  - `INVALID` becomes `rejected`.

  A missing result is treated as retryable.
- **Liked comes from Core only.** A product counts as liked only through Core's `likedProducts`.
  - Unacknowledged likes show as "Saving…".
  - A skipped or rejected like is never shown as liked.
- **Isolation:** events are sent only with the owning uid's token, through a flusher bound to
  one uid and one database.
- **Delivery and loss:**
  - At-least-once delivery, with ids that make repeats harmless.
  - No silent discard. Backpressure starts at 500 open events, and new swipes are refused visibly
    at 5,000.
  - Reported loss paths only: key-loss wipe, an abandoned guest, a 30-day expired database.
- **The feed never waits for the flush.** The client filters products that already have an event.

## Consequences

- Partial success is exact.
- The UI never claims an action took effect when it did not.
- Monitoring sees recorded, duplicate, skipped and invalid separately.

## Rejected

- An MMKV queue: no transactions.
- Client-side bisection: replaced by B3.
- Showing pending likes as liked: a skipped like would look real.
