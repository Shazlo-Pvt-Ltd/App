/**
 * Runs the real migrations on real SQLite through the fake platform, which simulates
 * SQLCipher's one behaviour the recovery logic depends on (see `fakeUserDbPlatform`).
 */
import { createHash } from 'crypto';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { fakeUserDbPlatform } from '../../../test/fakeUserDbPlatform';
import { databaseFileName, destroyUserDb, openUserDb } from '../userDb';
import { SCHEMA_VERSION } from '../userDbSchema';

const UID = 'firebase-uid-A';
const uidHash = createHash('sha256').update(UID).digest('hex');

describe('openUserDb', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'userdb-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('creates an encrypted database named after the uid hash, never the uid', async () => {
    const { platform, secrets } = fakeUserDbPlatform(dir);
    const onKeyLoss = jest.fn();
    const opened = await openUserDb(platform, UID, 'sqlcipher', onKeyLoss);

    expect(opened.outcome).toBe('created');
    expect(opened.uidHash).toBe(uidHash);
    expect(existsSync(join(dir, databaseFileName(uidHash)))).toBe(true);
    expect(databaseFileName(uidHash)).not.toContain(UID);
    expect(secrets.get(`db-key-${uidHash}`)).toMatch(/^[0-9a-f]{64}$/);
    expect(onKeyLoss).not.toHaveBeenCalled();
    opened.db.closeSync();
  });

  it('migrates to the current schema and records the owner in a canary', async () => {
    const { platform } = fakeUserDbPlatform(dir);
    const { db } = await openUserDb(platform, UID, 'sqlcipher', jest.fn());
    expect(db.getFirstSync<{ user_version: number }>('PRAGMA user_version;')?.user_version).toBe(SCHEMA_VERSION);
    const tables = db
      .getAllSync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name;")
      .map((t) => t.name);
    expect(tables).toEqual(['apollo_snapshot', 'checkout_attempt', 'meta', 'swipe_events']);
    expect(db.getFirstSync<{ value: string }>("SELECT value FROM meta WHERE key = 'canary';")?.value).toBe(uidHash);
    db.closeSync();
  });

  it('reopens the same data with the stored key', async () => {
    const { platform } = fakeUserDbPlatform(dir);
    const first = await openUserDb(platform, UID, 'sqlcipher', jest.fn());
    first.db.runSync(
      "INSERT INTO swipe_events (client_event_id, product_id, action, state, created_at) VALUES ('e1', 'p1', 'LIKE', 'pending', 1);",
    );
    first.db.closeSync();

    const second = await openUserDb(platform, UID, 'sqlcipher', jest.fn());
    expect(second.outcome).toBe('opened');
    expect(second.db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM swipe_events;')?.n).toBe(1);
    second.db.closeSync();
  });

  it('wipes, recreates and reports when the key is gone but the file remains', async () => {
    const { platform, secrets } = fakeUserDbPlatform(dir);
    (await openUserDb(platform, UID, 'sqlcipher', jest.fn())).db.closeSync();
    secrets.clear();

    const onKeyLoss = jest.fn();
    const reopened = await openUserDb(platform, UID, 'sqlcipher', onKeyLoss);
    expect(reopened.outcome).toBe('recreated_after_key_loss');
    expect(onKeyLoss).toHaveBeenCalledWith('database key missing');
    reopened.db.closeSync();
  });

  it('wipes, recreates and reports when the stored key does not open the file', async () => {
    const { platform, secrets } = fakeUserDbPlatform(dir);
    (await openUserDb(platform, UID, 'sqlcipher', jest.fn())).db.closeSync();
    secrets.set(`db-key-${uidHash}`, 'f'.repeat(64));

    const onKeyLoss = jest.fn();
    const reopened = await openUserDb(platform, UID, 'sqlcipher', onKeyLoss);
    expect(reopened.outcome).toBe('recreated_after_key_loss');
    expect(onKeyLoss).toHaveBeenCalledTimes(1);
    expect(reopened.db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM swipe_events;')?.n).toBe(0);
    reopened.db.closeSync();
  });

  it('refuses a malformed key rather than placing it in a PRAGMA, and recovers', async () => {
    const { platform, secrets } = fakeUserDbPlatform(dir);
    (await openUserDb(platform, UID, 'sqlcipher', jest.fn())).db.closeSync();
    secrets.set(`db-key-${uidHash}`, "abc'; DROP TABLE meta; --");

    const onKeyLoss = jest.fn();
    const reopened = await openUserDb(platform, UID, 'sqlcipher', onKeyLoss);
    expect(onKeyLoss).toHaveBeenCalledWith('Database key has an invalid format');
    expect(reopened.outcome).toBe('recreated_after_key_loss');
    reopened.db.closeSync();
  });

  it('never serves a database whose canary names another identity', async () => {
    const { platform } = fakeUserDbPlatform(dir);
    const opened = await openUserDb(platform, UID, 'sqlcipher', jest.fn());
    opened.db.runSync("UPDATE meta SET value = 'someone-else' WHERE key = 'canary';");
    opened.db.closeSync();

    const onKeyLoss = jest.fn();
    const reopened = await openUserDb(platform, UID, 'sqlcipher', onKeyLoss);
    expect(onKeyLoss).toHaveBeenCalledWith('Database belongs to another identity');
    expect(reopened.db.getFirstSync<{ value: string }>("SELECT value FROM meta WHERE key = 'canary';")?.value).toBe(
      uidHash,
    );
    reopened.db.closeSync();
  });

  it.each([
    ['the disk is full', 'database or disk is full'],
    ['the file is busy', 'database is locked'],
    ['reading fails', 'disk I/O error'],
  ])('keeps the file, and throws, when %s', async (_case, message) => {
    const { platform } = fakeUserDbPlatform(dir);
    const first = await openUserDb(platform, UID, 'sqlcipher', jest.fn());
    first.db.runSync(
      "INSERT INTO swipe_events (client_event_id, product_id, action, state, created_at) VALUES ('e1', 'p1', 'LIKE', 'pending', 1);",
    );
    first.db.closeSync();

    const failing = {
      ...platform,
      openDatabase: (name: string) => {
        const db = platform.openDatabase(name);
        return {
          ...db,
          execSync: (source: string) => {
            if (source.startsWith('PRAGMA journal_mode')) throw new Error(message);
            db.execSync(source);
          },
        };
      },
    };
    const onKeyLoss = jest.fn();
    await expect(openUserDb(failing, UID, 'sqlcipher', onKeyLoss)).rejects.toThrow(message);
    expect(onKeyLoss).not.toHaveBeenCalled();

    const again = await openUserDb(platform, UID, 'sqlcipher', onKeyLoss);
    expect(again.outcome).toBe('opened');
    expect(again.db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM swipe_events;')?.n).toBe(1);
    again.db.closeSync();
  });

  it('keeps a file written by a newer version of the app, and throws', async () => {
    const { platform } = fakeUserDbPlatform(dir);
    const first = await openUserDb(platform, UID, 'sqlcipher', jest.fn());
    first.db.execSync(`PRAGMA user_version = ${SCHEMA_VERSION + 1};`);
    first.db.closeSync();

    const onKeyLoss = jest.fn();
    await expect(openUserDb(platform, UID, 'sqlcipher', onKeyLoss)).rejects.toThrow(/is newer than this app/);
    expect(onKeyLoss).not.toHaveBeenCalled();
    expect(existsSync(join(dir, databaseFileName(uidHash)))).toBe(true);
  });

  it('wipes and reports a corrupt file', async () => {
    const { platform } = fakeUserDbPlatform(dir);
    (await openUserDb(platform, UID, 'sqlcipher', jest.fn())).db.closeSync();

    let opens = 0;
    const corruptOnce = {
      ...platform,
      openDatabase: (name: string) => {
        const db = platform.openDatabase(name);
        opens += 1;
        if (opens > 1) return db;
        return {
          ...db,
          getFirstSync: <T>(): T | null => {
            throw new Error('database disk image is malformed');
          },
        };
      },
    };
    const onKeyLoss = jest.fn();
    const reopened = await openUserDb(corruptOnce, UID, 'sqlcipher', onKeyLoss);
    expect(reopened.outcome).toBe('recreated_after_key_loss');
    expect(onKeyLoss).toHaveBeenCalledWith('database disk image is malformed');
    reopened.db.closeSync();
  });

  it('in Tier B opens without a key and stores no secret', async () => {
    const { platform, secrets } = fakeUserDbPlatform(dir);
    const opened = await openUserDb(platform, UID, 'none', jest.fn());
    expect(opened.outcome).toBe('opened');
    expect(secrets.size).toBe(0);
    opened.db.closeSync();
  });

  it('rejects an event in a state outside the outbox vocabulary', async () => {
    const { platform } = fakeUserDbPlatform(dir);
    const { db } = await openUserDb(platform, UID, 'sqlcipher', jest.fn());
    expect(() =>
      db.runSync(
        "INSERT INTO swipe_events (client_event_id, product_id, action, state, created_at) VALUES ('e1', 'p1', 'LIKE', 'acknowledged', 1);",
      ),
    ).toThrow(/CHECK constraint failed/);
    db.closeSync();
  });

  it('allows only one checkout pointer row', async () => {
    const { platform } = fakeUserDbPlatform(dir);
    const { db } = await openUserDb(platform, UID, 'sqlcipher', jest.fn());
    db.runSync("INSERT INTO checkout_attempt (id, start_key, phase, updated_at) VALUES (1, 'k', 'idle', 1);");
    expect(() =>
      db.runSync("INSERT INTO checkout_attempt (id, start_key, phase, updated_at) VALUES (2, 'k2', 'idle', 1);"),
    ).toThrow(/CHECK constraint failed/);
    db.closeSync();
  });
});

describe('destroyUserDb', () => {
  it('removes the file and its key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'userdb-'));
    try {
      const { platform, secrets } = fakeUserDbPlatform(dir);
      (await openUserDb(platform, UID, 'sqlcipher', jest.fn())).db.closeSync();
      await destroyUserDb(platform, uidHash);
      expect(existsSync(join(dir, databaseFileName(uidHash)))).toBe(false);
      expect(secrets.has(`db-key-${uidHash}`)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
