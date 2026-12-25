/**
 * One SQLite database per signed-in identity (architecture sections 7 and 9).
 *
 * - The file is named after sha256(uid), never the uid itself.
 * - Tier A: encrypted with SQLCipher, keyed by a random 256-bit key kept in SecureStore.
 *   Tier B (decision U16, only if SQLCipher is unavailable): no key, and the caller keeps the
 *   Apollo snapshot off.
 * - A canary row holds the uid hash. A missing key, a file SQLite cannot read (wrong key, or
 *   corrupt), or a canary for another identity means the file is unreadable or not this
 *   user's: it is deleted and recreated, and the loss is reported. That is the only accepted
 *   loss path. Any other failure to open (a full disk, an I/O error, a schema newer than this
 *   app) keeps the file, with its unsent swipes and checkout pointer, and is thrown.
 * - All work uses the one keyed connection. `withExclusiveTransactionAsync` opens a second
 *   connection that SQLCipher's key does not reach, so it is never used here.
 */
import { MIGRATIONS, SCHEMA_VERSION } from './userDbSchema';

export type Encryption = 'sqlcipher' | 'none';

/** The subset of expo-sqlite's SQLiteDatabase this module and its callers use. */
export interface Database {
  execSync(source: string): void;
  runSync(source: string, ...params: (string | number | null)[]): { changes: number };
  getFirstSync<T>(source: string, ...params: (string | number | null)[]): T | null;
  getAllSync<T>(source: string, ...params: (string | number | null)[]): T[];
  withTransactionSync(task: () => void): void;
  closeSync(): void;
}

/** Native capabilities, injected so the recovery logic can be tested without a device. */
export interface UserDbPlatform {
  openDatabase(fileName: string): Database;
  deleteDatabase(fileName: string): void;
  getSecret(name: string): Promise<string | null>;
  setSecret(name: string, value: string): Promise<void>;
  deleteSecret(name: string): Promise<void>;
  sha256Hex(value: string): Promise<string>;
  randomHex(bytes: number): string;
}

export type OpenOutcome = 'opened' | 'created' | 'recreated_after_key_loss';

export interface OpenedUserDb {
  db: Database;
  uidHash: string;
  outcome: OpenOutcome;
}

const KEY_BYTES = 32;
const KEY_PATTERN = /^[0-9a-f]{64}$/;
const CANARY_KEY = 'canary';
const BAD_KEY = 'Database key has an invalid format';
const OTHER_IDENTITY = 'Database belongs to another identity';
/** SQLite's own words (also SQLCipher's for a wrong key) for a file that can never be read. */
const UNREADABLE_FILE = /file is not a database|malformed/i;

/** Whether the file is lost for good or not this user's, rather than failing to open just now. */
function isLost(error: unknown): error is Error {
  if (!(error instanceof Error)) return false;
  return error.message === BAD_KEY || error.message === OTHER_IDENTITY || UNREADABLE_FILE.test(error.message);
}

export function databaseFileName(uidHash: string): string {
  return `user-${uidHash}.db`;
}

function secretName(uidHash: string): string {
  return `db-key-${uidHash}`;
}

/**
 * SQLCipher's raw-key form. PRAGMA cannot take bound parameters, so the key is validated as
 * exactly 64 lowercase hex characters before it is placed in the statement.
 */
function keyPragma(hexKey: string): string {
  if (!KEY_PATTERN.test(hexKey)) {
    throw new Error(BAD_KEY);
  }
  return `PRAGMA key = "x'${hexKey}'";`;
}

function migrate(db: Database): void {
  const row = db.getFirstSync<{ user_version: number }>('PRAGMA user_version;');
  const current = row?.user_version ?? 0;
  if (current > SCHEMA_VERSION) {
    throw new Error(`Database schema ${current} is newer than this app (${SCHEMA_VERSION})`);
  }
  for (let version = current; version < SCHEMA_VERSION; version += 1) {
    const sql = MIGRATIONS[version];
    if (sql === undefined) throw new Error(`Missing migration ${version + 1}`);
    db.withTransactionSync(() => {
      db.execSync(sql);
      // user_version cannot be bound either; `version + 1` is an integer we computed.
      db.execSync(`PRAGMA user_version = ${version + 1};`);
    });
  }
}

/** Opens the file, applies the key, and proves the file is readable and belongs to `uidHash`. */
function openVerified(platform: UserDbPlatform, uidHash: string, hexKey: string | null): Database {
  const db = platform.openDatabase(databaseFileName(uidHash));
  try {
    if (hexKey !== null) db.execSync(keyPragma(hexKey));
    // With a wrong key SQLCipher fails on the first read, not on open.
    db.getFirstSync('SELECT count(*) AS n FROM sqlite_master;');
    db.execSync('PRAGMA journal_mode = WAL;');
    migrate(db);
    const canary = db.getFirstSync<{ value: string }>('SELECT value FROM meta WHERE key = ?;', CANARY_KEY);
    if (canary === null) {
      db.runSync('INSERT INTO meta (key, value) VALUES (?, ?);', CANARY_KEY, uidHash);
    } else if (canary.value !== uidHash) {
      throw new Error(OTHER_IDENTITY);
    }
    return db;
  } catch (error) {
    db.closeSync();
    throw error;
  }
}

/** True when the file did not exist before (opening creates it empty and readable). */
function isNewEmptyFile(platform: UserDbPlatform, uidHash: string): boolean {
  const db = platform.openDatabase(databaseFileName(uidHash));
  try {
    const row = db.getFirstSync<{ n: number }>('SELECT count(*) AS n FROM sqlite_master;');
    return (row?.n ?? 0) === 0;
  } catch {
    return false;
  } finally {
    db.closeSync();
  }
}

async function freshKey(platform: UserDbPlatform, uidHash: string, encryption: Encryption): Promise<string | null> {
  if (encryption === 'none') return null;
  const key = platform.randomHex(KEY_BYTES);
  await platform.setSecret(secretName(uidHash), key);
  return key;
}

/**
 * Opens (or creates) the database for `uid`. `onKeyLoss` is told when an unreadable file was
 * wiped, so the caller can report it and show the "check your orders" notice (section 11.2).
 * Rejects, leaving the file alone, when it cannot be opened for a reason that may pass.
 */
export async function openUserDb(
  platform: UserDbPlatform,
  uid: string,
  encryption: Encryption,
  onKeyLoss: (reason: string) => void,
): Promise<OpenedUserDb> {
  const uidHash = await platform.sha256Hex(uid);
  const storedKey = encryption === 'sqlcipher' ? await platform.getSecret(secretName(uidHash)) : null;

  if (encryption === 'sqlcipher' && storedKey === null) {
    // No key: a first open, or the key is gone. An existing encrypted file cannot be read
    // without its key, while a new file is readable and empty; that tells the two apart.
    const lostExistingFile = !isNewEmptyFile(platform, uidHash);
    if (lostExistingFile) onKeyLoss('database key missing');
    platform.deleteDatabase(databaseFileName(uidHash));
    const key = await freshKey(platform, uidHash, encryption);
    return {
      db: openVerified(platform, uidHash, key),
      uidHash,
      outcome: lostExistingFile ? 'recreated_after_key_loss' : 'created',
    };
  }

  try {
    return { db: openVerified(platform, uidHash, storedKey), uidHash, outcome: 'opened' };
  } catch (error) {
    if (!isLost(error)) throw error;
    onKeyLoss(error.message);
    platform.deleteDatabase(databaseFileName(uidHash));
    const key = await freshKey(platform, uidHash, encryption);
    return { db: openVerified(platform, uidHash, key), uidHash, outcome: 'recreated_after_key_loss' };
  }
}

/** Deletes a user's database and its key (account deletion, abandoned guest, 30-day expiry). */
export async function destroyUserDb(platform: UserDbPlatform, uidHash: string): Promise<void> {
  platform.deleteDatabase(databaseFileName(uidHash));
  await platform.deleteSecret(secretName(uidHash));
}
