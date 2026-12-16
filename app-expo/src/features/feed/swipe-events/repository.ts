/**
 * The swipe queue on one identity's database (architecture sections 7 and 12). Every change is
 * one synchronous SQLite transaction, so a crash leaves each swipe in exactly one state.
 *
 * A swipe leaves the open states only through its own result from Core. A decided swipe keeps
 * only its id, product, action, state and time; the rest is cleared when it is decided.
 */
import type { Database } from '../../../infrastructure/storage/userDb';
import {
  BATCH_SIZE_MAX,
  DEAD_LETTER_MAX,
  FINAL_RETENTION_MS,
  HARD_LIMIT_OPEN,
  type LikeProgress,
  type Outcome,
  type SwipeAction,
  type SwipeEvent,
} from './domain/queue';

const OPEN_STATES = "('pending', 'in_flight', 'retryable')";

interface EventRow {
  client_event_id: string;
  product_id: string;
  action: SwipeAction;
  slate_id: string | null;
  position: number | null;
  dwell_ms: number | null;
  created_at: number;
}

function toEvent(row: EventRow): SwipeEvent {
  return {
    clientEventId: row.client_event_id,
    productId: row.product_id,
    action: row.action,
    slateId: row.slate_id,
    position: row.position,
    dwellMs: row.dwell_ms,
    createdAt: row.created_at,
  };
}

export type InsertResult = 'queued' | 'full';

export interface PurgeResult {
  /** Refused swipes removed because the dead-letter list was over its limit: each is reported. */
  prunedRejected: number;
}

export interface SwipeRepository {
  /** Stores a new swipe. Refuses at the hard limit; never drops another swipe to make room. */
  insert(event: SwipeEvent): InsertResult;
  /** On opening a database: swipes that were being sent when the app stopped are sent again. */
  recoverInFlight(): number;
  /** Marks up to a batch of due swipes as being sent, oldest first, and returns them. */
  takeBatch(batchId: string, now: number): SwipeEvent[];
  /** Applies Core's answer for each swipe of a batch. */
  settle(batchId: string, outcomes: readonly Outcome[], now: number, retryAt: number): void;
  /** The whole send failed: every swipe of the batch is sent again from `retryAt`. */
  failBatch(batchId: string, retryAt: number): void;
  openCount(): number;
  pendingCount(): number;
  /** When the next swipe waiting for a retry is due, or null if none waits. */
  nextRetryAt(): number | null;
  /**
   * Products for the slate filter: a swipe Core has not answered yet, or answered at or after
   * `answeredSince` (when the cards were asked for: Core may have picked them before it knew).
   * Swipes answered earlier are left to Core, which leaves them out, or shows them again on
   * purpose after feedRestart.
   */
  swipedProductIds(answeredSince: number): Set<string>;
  /** Likes still on their way to Core, and likes it answered without keeping since `since`. */
  likeProgress(since: number): LikeProgress;
  purge(now: number): PurgeResult;
}

export function createSwipeRepository(db: Database): SwipeRepository {
  return {
    insert(event) {
      let result: InsertResult = 'queued';
      db.withTransactionSync(() => {
        if (countOpen(db) >= HARD_LIMIT_OPEN) {
          result = 'full';
          return;
        }
        db.runSync(
          `INSERT INTO swipe_events
             (client_event_id, product_id, action, slate_id, position, dwell_ms, state, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'pending', ?);`,
          event.clientEventId,
          event.productId,
          event.action,
          event.slateId,
          event.position,
          event.dwellMs,
          event.createdAt,
        );
      });
      return result;
    },

    recoverInFlight() {
      return db.runSync(
        "UPDATE swipe_events SET state = 'retryable', batch_id = NULL, next_attempt_at = NULL WHERE state = 'in_flight';",
      ).changes;
    },

    takeBatch(batchId, now) {
      let rows: EventRow[] = [];
      db.withTransactionSync(() => {
        rows = db.getAllSync<EventRow>(
          `SELECT client_event_id, product_id, action, slate_id, position, dwell_ms, created_at
             FROM swipe_events
            WHERE state = 'pending'
               OR (state = 'retryable' AND (next_attempt_at IS NULL OR next_attempt_at <= ?))
            ORDER BY created_at, rowid
            LIMIT ?;`,
          now,
          BATCH_SIZE_MAX,
        );
        for (const row of rows) {
          db.runSync(
            "UPDATE swipe_events SET state = 'in_flight', batch_id = ?, attempts = attempts + 1 WHERE client_event_id = ?;",
            batchId,
            row.client_event_id,
          );
        }
      });
      return rows.map(toEvent);
    },

    settle(batchId, outcomes, now, retryAt) {
      db.withTransactionSync(() => {
        for (const outcome of outcomes) settleOne(db, batchId, outcome, now, retryAt);
      });
    },

    failBatch(batchId, retryAt) {
      db.runSync(
        "UPDATE swipe_events SET state = 'retryable', batch_id = NULL, next_attempt_at = ? WHERE state = 'in_flight' AND batch_id = ?;",
        retryAt,
        batchId,
      );
    },

    openCount: () => countOpen(db),

    pendingCount() {
      return db.getFirstSync<{ n: number }>("SELECT count(*) AS n FROM swipe_events WHERE state = 'pending';")?.n ?? 0;
    },

    nextRetryAt() {
      const row = db.getFirstSync<{ at: number | null }>(
        "SELECT min(next_attempt_at) AS at FROM swipe_events WHERE state = 'retryable';",
      );
      return row?.at ?? null;
    },

    swipedProductIds(answeredSince) {
      const rows = db.getAllSync<{ product_id: string }>(
        `SELECT DISTINCT product_id FROM swipe_events WHERE state IN ${OPEN_STATES} OR decided_at >= ?;`,
        answeredSince,
      );
      return new Set(rows.map((row) => row.product_id));
    },

    likeProgress(since) {
      const row = db.getFirstSync<{ saving: number | null; notKept: number | null }>(
        `SELECT sum(state IN ${OPEN_STATES}) AS saving,
                sum(state IN ('skipped', 'rejected') AND decided_at >= ?) AS notKept
           FROM swipe_events WHERE action = 'LIKE';`,
        since,
      );
      return { saving: row?.saving ?? 0, notKept: row?.notKept ?? 0 };
    },

    purge(now) {
      let prunedRejected = 0;
      db.withTransactionSync(() => {
        db.runSync(
          "DELETE FROM swipe_events WHERE state IN ('recorded', 'skipped') AND decided_at < ?;",
          now - FINAL_RETENTION_MS,
        );
        prunedRejected = db.runSync(
          `DELETE FROM swipe_events WHERE client_event_id IN (
             SELECT client_event_id FROM swipe_events WHERE state = 'rejected'
              ORDER BY decided_at DESC, rowid DESC LIMIT -1 OFFSET ?);`,
          DEAD_LETTER_MAX,
        ).changes;
      });
      return { prunedRejected };
    },
  };
}

function countOpen(db: Database): number {
  return (
    db.getFirstSync<{ n: number }>(`SELECT count(*) AS n FROM swipe_events WHERE state IN ${OPEN_STATES};`)?.n ?? 0
  );
}

/** Only a swipe still in this batch is changed, so a late answer cannot overwrite a newer one. */
function settleOne(db: Database, batchId: string, outcome: Outcome, now: number, retryAt: number): void {
  const where = "WHERE client_event_id = ? AND state = 'in_flight' AND batch_id = ?;";
  switch (outcome.state) {
    case 'recorded':
    case 'skipped':
      db.runSync(
        `UPDATE swipe_events SET state = ?, decided_at = ?, batch_id = NULL, slate_id = NULL, position = NULL,
           dwell_ms = NULL, next_attempt_at = NULL ${where}`,
        outcome.state,
        now,
        outcome.clientEventId,
        batchId,
      );
      return;
    case 'rejected':
      db.runSync(
        `UPDATE swipe_events SET state = 'rejected', decided_at = ?, batch_id = NULL, result_code = ?, result_field = ?,
           next_attempt_at = NULL ${where}`,
        now,
        outcome.code,
        outcome.field,
        outcome.clientEventId,
        batchId,
      );
      return;
    case 'retryable':
      db.runSync(
        `UPDATE swipe_events SET state = 'retryable', batch_id = NULL, next_attempt_at = ? ${where}`,
        retryAt,
        outcome.clientEventId,
        batchId,
      );
  }
}
