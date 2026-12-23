/** The checkout pointer on real SQLite with the real migrations (see `fakeUserDbPlatform`). */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { openUserDb, type Database } from '../../../infrastructure/storage/userDb';
import { fakeUserDbPlatform } from '../../../test/fakeUserDbPlatform';
import { createAttemptStore } from '../data/attemptStore';

let dir: string;
let platform: ReturnType<typeof fakeUserDbPlatform>['platform'];
let db: Database;

const open = async () => (await openUserDb(platform, 'uid-A', 'sqlcipher', () => undefined)).db;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'checkout-'));
  platform = fakeUserDbPlatform(dir).platform;
  db = await open();
});

afterEach(() => {
  db.closeSync();
  rmSync(dir, { recursive: true, force: true });
});

describe('the checkout pointer', () => {
  it('holds only the start key, the attempt id, the phase and the time: no address, lines or prices', () => {
    const columns = db
      .getAllSync<{ name: string }>('PRAGMA table_info(checkout_attempt);')
      .map((column) => column.name)
      .sort();
    expect(columns).toEqual(['attempt_id', 'id', 'phase', 'start_key', 'updated_at']);
  });

  it('writes, overwrites and clears one row', () => {
    const store = createAttemptStore(db);
    expect(store.read()).toBeNull();
    store.write({ startKey: 'k1', attemptId: null, phase: 'starting', updatedAt: 1 });
    store.write({ startKey: 'k1', attemptId: 'a1', phase: 'confirming', updatedAt: 2 });
    expect(store.read()).toEqual({ startKey: 'k1', attemptId: 'a1', phase: 'confirming', updatedAt: 2 });
    expect(db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM checkout_attempt;')?.n).toBe(1);
    store.clear();
    expect(store.read()).toBeNull();
  });

  it('stays in the database through sign-out, for the next sign-in to reconcile', async () => {
    createAttemptStore(db).write({ startKey: 'k1', attemptId: 'a1', phase: 'confirming', updatedAt: 2 });
    db.closeSync();
    db = await open();
    expect(createAttemptStore(db).read()).toEqual({
      startKey: 'k1',
      attemptId: 'a1',
      phase: 'confirming',
      updatedAt: 2,
    });
  });
});
