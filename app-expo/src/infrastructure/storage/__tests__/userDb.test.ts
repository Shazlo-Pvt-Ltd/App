/**
 * Runs the real migrations on real SQLite (Node's built-in node:sqlite). SQLCipher itself is
 * not available here, so the fake platform simulates the one behaviour the recovery logic
 * depends on: a file created with key K cannot be read without K. Encryption on a device is
 * proved separately by P0 spike 4.
 */
import { createHash, randomBytes } from 'crypto';
import { existsSync, mkdtempSync, rmSync, unlinkSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { DatabaseSync } from 'node:sqlite';

import { databaseFileName, destroyUserDb, openUserDb, type Database, type UserDbPlatform } from '../userDb';
import { SCHEMA_VERSION } from '../userDbSchema';

const KEY_PRAGMA = /^PRAGMA key = "x'([0-9a-f]+)'";$/;

function fakePlatform(dir: string) {
  const secrets = new Map<string, string>();
  /** The key each file was created with: what SQLCipher would demand on every read. */
  const fileKeys = new Map<string, string | null>();

  function wrap(fileName: string, raw: DatabaseSync): Database {
    let providedKey: string | null = null;
    const checkReadable = () => {
      if (!fileKeys.has(fileName)) {
        fileKeys.set(fileName, providedKey);
        return;
      }
      if (fileKeys.get(fileName) !== providedKey) throw new Error('file is not a database');
    };
    return {
      execSync(source) {
        const key = KEY_PRAGMA.exec(source.trim());
        if (key) {
          providedKey = key[1] ?? null;
          return;
        }
        checkReadable();
        raw.exec(source);
      },
      runSync(source, ...params) {
        checkReadable();
        return { changes: Number(raw.prepare(source).run(...params).changes) };
      },
      getFirstSync<T>(source: string, ...params: (string | number | null)[]) {
        checkReadable();
        return (raw.prepare(source).get(...params) as T | undefined) ?? null;
      },
      getAllSync<T>(source: string, ...params: (string | number | null)[]) {
        checkReadable();
        return raw.prepare(source).all(...params) as T[];
      },
      withTransactionSync(task) {
        raw.exec('BEGIN');
        try {
          task();
          raw.exec('COMMIT');
        } catch (error) {
          raw.exec('ROLLBACK');
          throw error;
        }
      },
      closeSync() {
        raw.close();
      },
    };
  }

  const platform: UserDbPlatform = {
    openDatabase: (fileName) => wrap(fileName, new DatabaseSync(join(dir, fileName))),
    deleteDatabase: (fileName) => {
      for (const suffix of ['', '-wal', '-shm']) {
        const path = join(dir, fileName + suffix);
        if (existsSync(path)) unlinkSync(path);
      }
      fileKeys.delete(fileName);
    },
    getSecret: async (name) => secrets.get(name) ?? null,
    setSecret: async (name, value) => {
      secrets.set(name, value);
    },
    deleteSecret: async (name) => {
      secrets.delete(name);
    },
    sha256Hex: async (value) => createHash('sha256').update(value).digest('hex'),
    randomHex: (bytes) => randomBytes(bytes).toString('hex'),
  };
  return { platform, secrets, fileKeys };
}

const UID = 'firebase-uid-A';
const uidHash = createHash('sha256').update(UID).digest('hex');

describe('openUserDb', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'userdb-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('creates an encrypted database named after the uid hash, never the uid', async () => {
    const { platform, secrets } = fakePlatform(dir);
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
    const { platform } = fakePlatform(dir);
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
    const { platform } = fakePlatform(dir);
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
    const { platform, secrets } = fakePlatform(dir);
    (await openUserDb(platform, UID, 'sqlcipher', jest.fn())).db.closeSync();
    secrets.clear();

    const onKeyLoss = jest.fn();
    const reopened = await openUserDb(platform, UID, 'sqlcipher', onKeyLoss);
    expect(reopened.outcome).toBe('recreated_after_key_loss');
    expect(onKeyLoss).toHaveBeenCalledWith('database key missing');
    reopened.db.closeSync();
  });

  it('wipes, recreates and reports when the stored key does not open the file', async () => {
    const { platform, secrets } = fakePlatform(dir);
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
    const { platform, secrets } = fakePlatform(dir);
    (await openUserDb(platform, UID, 'sqlcipher', jest.fn())).db.closeSync();
    secrets.set(`db-key-${uidHash}`, "abc'; DROP TABLE meta; --");

    const onKeyLoss = jest.fn();
    const reopened = await openUserDb(platform, UID, 'sqlcipher', onKeyLoss);
    expect(onKeyLoss).toHaveBeenCalledWith('Database key has an invalid format');
    expect(reopened.outcome).toBe('recreated_after_key_loss');
    reopened.db.closeSync();
  });

  it('never serves a database whose canary names another identity', async () => {
    const { platform } = fakePlatform(dir);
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

  it('in Tier B opens without a key and stores no secret', async () => {
    const { platform, secrets } = fakePlatform(dir);
    const opened = await openUserDb(platform, UID, 'none', jest.fn());
    expect(opened.outcome).toBe('opened');
    expect(secrets.size).toBe(0);
    opened.db.closeSync();
  });

  it('rejects an event in a state outside the outbox vocabulary', async () => {
    const { platform } = fakePlatform(dir);
    const { db } = await openUserDb(platform, UID, 'sqlcipher', jest.fn());
    expect(() =>
      db.runSync(
        "INSERT INTO swipe_events (client_event_id, product_id, action, state, created_at) VALUES ('e1', 'p1', 'LIKE', 'acknowledged', 1);",
      ),
    ).toThrow(/CHECK constraint failed/);
    db.closeSync();
  });

  it('allows only one checkout pointer row', async () => {
    const { platform } = fakePlatform(dir);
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
      const { platform, secrets } = fakePlatform(dir);
      (await openUserDb(platform, UID, 'sqlcipher', jest.fn())).db.closeSync();
      await destroyUserDb(platform, uidHash);
      expect(existsSync(join(dir, databaseFileName(uidHash)))).toBe(false);
      expect(secrets.has(`db-key-${uidHash}`)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
