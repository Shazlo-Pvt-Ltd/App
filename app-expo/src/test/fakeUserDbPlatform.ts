/**
 * A `UserDbPlatform` on real SQLite (Node's built-in node:sqlite), so tests run the real
 * migrations. SQLCipher itself is not available here, so it simulates the one behaviour the
 * recovery logic depends on: a file created with key K cannot be read without K. Encryption on
 * a device is proved separately by P0 spike 4.
 */
import { createHash, randomBytes } from 'crypto';
import { existsSync, unlinkSync } from 'fs';
import { join } from 'path';
import { DatabaseSync } from 'node:sqlite';

import type { Database, UserDbPlatform } from '../infrastructure/storage/userDb';

const KEY_PRAGMA = /^PRAGMA key = "x'([0-9a-f]+)'";$/;

export function fakeUserDbPlatform(dir: string) {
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
