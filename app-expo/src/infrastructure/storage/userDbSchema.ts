/**
 * Schema of the per-user database (architecture sections 7, 11.2, 12).
 * Migrations only move forward; each entry runs once, in order, inside one transaction.
 * A merged migration is never edited: add a new one.
 */
export const MIGRATIONS: readonly string[] = [
  // 1: initial tables
  `
  CREATE TABLE meta (
    key   TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );

  -- Swipe outbox. Open states: pending, in_flight, retryable.
  -- Final states: recorded, skipped, rejected (section 12).
  CREATE TABLE swipe_events (
    client_event_id TEXT PRIMARY KEY NOT NULL,
    product_id      TEXT NOT NULL,
    action          TEXT NOT NULL CHECK (action IN ('LIKE', 'DISLIKE', 'CART', 'SAVE')),
    slate_id        TEXT,
    position        INTEGER CHECK (position BETWEEN 0 AND 1000),
    dwell_ms        INTEGER CHECK (dwell_ms BETWEEN 0 AND 3600000),
    state           TEXT NOT NULL CHECK (state IN ('pending', 'in_flight', 'retryable', 'recorded', 'skipped', 'rejected')),
    batch_id        TEXT,
    attempts        INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER,
    result_code     TEXT,
    result_field    TEXT,
    created_at      INTEGER NOT NULL,
    decided_at      INTEGER
  );
  CREATE INDEX swipe_events_by_state ON swipe_events (state, next_attempt_at, created_at);

  -- Checkout pointer only (section 11.2): never addresses, lines, prices or totals.
  CREATE TABLE checkout_attempt (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    start_key  TEXT NOT NULL,
    attempt_id TEXT,
    phase      TEXT NOT NULL CHECK (phase IN ('idle', 'starting', 'open', 'confirming', 'cancelling', 'reconciling', 'committed', 'closed')),
    updated_at INTEGER NOT NULL
  );

  -- Selective Apollo snapshot (section 8). Tier A only; deleted at sign-out.
  CREATE TABLE apollo_snapshot (
    document      TEXT PRIMARY KEY NOT NULL,
    cache_version TEXT NOT NULL,
    data          TEXT NOT NULL,
    updated_at    INTEGER NOT NULL
  );
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;
