/**
 * The checkout pointer on one identity's database (architecture sections 7 and 11.2): one row,
 * `start_key`, `attempt_id`, `phase` and `updated_at`, and nothing else. No address, lines,
 * prices, totals, quote or note is ever written here. Each change is one synchronous write,
 * made before the request it describes is sent.
 *
 * The row stays in that person's database through sign-out (section 9), so an attempt whose
 * outcome is unknown is reconciled the next time they sign in.
 */
import type { Database } from '../../../infrastructure/storage/userDb';
import type { Pointer, StoredPhase } from '../domain/checkoutRules';

export interface AttemptStore {
  read(): Pointer | null;
  write(pointer: Pointer): void;
  /** Back to idle: no attempt. */
  clear(): void;
}

interface Row {
  start_key: string;
  attempt_id: string | null;
  phase: StoredPhase | 'idle' | 'reconciling';
  updated_at: number;
}

export function createAttemptStore(db: Database): AttemptStore {
  return {
    read() {
      const row = db.getFirstSync<Row>(
        'SELECT start_key, attempt_id, phase, updated_at FROM checkout_attempt WHERE id = 1;',
      );
      if (!row || row.phase === 'idle') return null;
      // The table allows `reconciling`, though this app never writes it. Were it found, the last
      // request would be unknown: it reads as a start, which never resends a confirm by itself.
      const phase: StoredPhase = row.phase === 'reconciling' ? 'starting' : row.phase;
      return { startKey: row.start_key, attemptId: row.attempt_id, phase, updatedAt: row.updated_at };
    },

    write(pointer) {
      db.runSync(
        `INSERT INTO checkout_attempt (id, start_key, attempt_id, phase, updated_at) VALUES (1, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET start_key = excluded.start_key, attempt_id = excluded.attempt_id,
           phase = excluded.phase, updated_at = excluded.updated_at;`,
        pointer.startKey,
        pointer.attemptId,
        pointer.phase,
        pointer.updatedAt,
      );
    },

    clear() {
      db.runSync('DELETE FROM checkout_attempt WHERE id = 1;');
    },
  };
}
