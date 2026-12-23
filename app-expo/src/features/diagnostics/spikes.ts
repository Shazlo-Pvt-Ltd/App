/**
 * The P0 device spikes (architecture section 17) that can run inside the app. Each returns a
 * short result to read off the screen, or throws with the reason it failed.
 *
 * Spikes 1 (the build itself), 6 (Play upload) and 9 (installing over the live app) happen
 * outside the app; spike 5 (swipe at 60 fps) is the drag card on the diagnostics screen.
 * Spike 4's "the snapshot restores after a kill" spans two launches, so it is two steps.
 */
import type { ApolloClient } from '@apollo/client';

import {
  currentFirebaseUid,
  signInAnonymously,
  signInWithEmail,
  signInWithGoogleIdToken,
} from '../../infrastructure/firebase/firebase';
import { getGoogleAccount } from '../../infrastructure/firebase/google';
import { createCache } from '../../infrastructure/graphql/cache';
import type { DiagnosticsQuery } from '../../infrastructure/graphql/gql/graphql';
import type { AuthPort } from '../../infrastructure/graphql/links';
import { databaseFileName, destroyUserDb, openUserDb, type UserDbPlatform } from '../../infrastructure/storage/userDb';
import { DIAGNOSTICS_QUERY, DIAGNOSTICS_START_SESSION } from './api/diagnostics';

/** Spike 2: anonymous sign-in, then Core creates (or finds) the guest row. */
export async function guestSessionSpike(client: ApolloClient): Promise<string> {
  const uid = currentFirebaseUid() ?? (await signInAnonymously());
  const { data } = await client.mutate({ mutation: DIAGNOSTICS_START_SESSION });
  if (!data) throw new Error('startSession returned no data');
  return `uid ${uid.slice(0, 6)}…, Core role ${data.startSession.role}`;
}

/** Spike 2: Google sign-in through Firebase, then Core's session. */
export async function googleSessionSpike(client: ApolloClient): Promise<string> {
  const account = await getGoogleAccount();
  if (account === null) return 'cancelled by the person';
  const uid = await signInWithGoogleIdToken(account.idToken);
  const { data } = await client.mutate({ mutation: DIAGNOSTICS_START_SESSION });
  return `uid ${uid.slice(0, 6)}…, Core role ${data?.startSession.role ?? 'unknown'}`;
}

/**
 * Spike 2: email and password sign-in, then Core's session. The account is a test user added
 * in the dev Firebase console; its details are typed on the phone, never built into the app.
 */
export async function emailSessionSpike(client: ApolloClient, email: string, password: string): Promise<string> {
  if (email.trim() === '' || password === '') throw new Error('enter the test account email and password first');
  const uid = await signInWithEmail(email.trim(), password);
  const { data } = await client.mutate({ mutation: DIAGNOSTICS_START_SESSION });
  if (!data) throw new Error('startSession returned no data');
  return `uid ${uid.slice(0, 6)}…, Core role ${data.startSession.role}`;
}

/** Spike 3: the provider hands out an App Check token. */
export async function appCheckSpike(auth: AuthPort): Promise<string> {
  const token = await auth.getAppCheckToken();
  if (token === null) throw new Error('no App Check token (see the logged warning)');
  return `token received (${token.length} characters)`;
}

/** Spike 8: a forced refresh yields a different ID token, and Core accepts it. */
export async function tokenRefreshSpike(auth: AuthPort, client: ApolloClient): Promise<string> {
  const before = await auth.getIdToken();
  if (before === null) throw new Error('sign in first (run the guest spike)');
  await auth.refreshIdToken();
  const after = await auth.getIdToken();
  if (after === null || after === before) throw new Error('the token did not change after a forced refresh');
  // The headers link reads the token on every request, so this one carries the refreshed token.
  const { data } = await client.mutate({ mutation: DIAGNOSTICS_START_SESSION });
  if (!data) throw new Error('startSession returned no data for the refreshed token');
  return `new token after forced refresh; Core accepted it (role ${data.startSession.role})`;
}

/**
 * Spike 4, which decides Tier A or B (section 7): SQLCipher is compiled in, the file cannot
 * be read without its key, and it reopens with the key from SecureStore.
 */
export async function sqlcipherSpike(platform: UserDbPlatform): Promise<string> {
  const uid = `spike-${platform.randomHex(8)}`;
  const keyLosses: string[] = [];
  const first = await openUserDb(platform, uid, 'sqlcipher', (reason) => keyLosses.push(reason));
  try {
    const cipher = first.db.getFirstSync<{ cipher_version: string }>('PRAGMA cipher_version;');
    if (!cipher?.cipher_version) throw new Error('SQLCipher is not compiled in (no cipher_version): Tier B');
    first.db.runSync('INSERT INTO meta (key, value) VALUES (?, ?);', 'spike', 'written');
    first.db.closeSync();

    const raw = platform.openDatabase(databaseFileName(first.uidHash));
    let readableWithoutKey = true;
    try {
      raw.getFirstSync('SELECT count(*) AS n FROM sqlite_master;');
    } catch {
      readableWithoutKey = false;
    } finally {
      raw.closeSync();
    }
    if (readableWithoutKey) throw new Error('the file opens without its key: it is not encrypted');

    const second = await openUserDb(platform, uid, 'sqlcipher', (reason) => keyLosses.push(reason));
    const row = second.db.getFirstSync<{ value: string }>('SELECT value FROM meta WHERE key = ?;', 'spike');
    second.db.closeSync();
    if (second.outcome !== 'opened' || row?.value !== 'written' || keyLosses.length > 0) {
      throw new Error(`reopen failed: ${second.outcome}, key losses: ${keyLosses.join('; ') || 'none'}`);
    }
    return `SQLCipher ${cipher.cipher_version}; unreadable without key; reopened with key`;
  } finally {
    await destroyUserDb(platform, first.uidHash);
  }
}

/** A fixed identity, so the restore step finds the file and key the save step left behind. */
const SNAPSHOT_SPIKE_UID = 'spike-snapshot';
const SNAPSHOT_DOCUMENT = 'Diagnostics';
const SNAPSHOT_CACHE_VERSION = 'spike';
const SAVED_BY_RUNTIME_KEY = 'spike_saved_by_runtime';

let runtimeId: string | undefined;

/**
 * Different in each JavaScript runtime. It tells the restore step that the app restarted
 * since the save; it cannot tell a force-stop from a JavaScript reload, so the person
 * running the spike force-stops the app.
 */
function thisRuntime(platform: UserDbPlatform): string {
  runtimeId ??= platform.randomHex(8);
  return runtimeId;
}

/**
 * Spike 4, snapshot step 1: Apollo's result for the diagnostics query is saved in an encrypted
 * database (section 8). The file and its SecureStore key are left for step 2.
 */
export async function snapshotSaveSpike(
  client: ApolloClient,
  platform: UserDbPlatform,
  runtime = thisRuntime(platform),
): Promise<string> {
  const { data } = await client.query({ query: DIAGNOSTICS_QUERY });
  if (!data) throw new Error('Core has not answered the diagnostics query');
  const { db, outcome } = await openUserDb(platform, SNAPSHOT_SPIKE_UID, 'sqlcipher', () => undefined);
  try {
    db.withTransactionSync(() => {
      db.runSync(
        'INSERT OR REPLACE INTO apollo_snapshot (document, cache_version, data, updated_at) VALUES (?, ?, ?, ?);',
        SNAPSHOT_DOCUMENT,
        SNAPSHOT_CACHE_VERSION,
        JSON.stringify(data),
        Date.now(),
      );
      db.runSync('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?);', SAVED_BY_RUNTIME_KEY, runtime);
    });
  } finally {
    db.closeSync();
  }
  return `saved (${outcome}); now force-stop the app, reopen it and run step 2`;
}

/**
 * Spike 4, snapshot step 2, after the app restarted: the database reopens with the key from
 * SecureStore and Apollo reads the saved result back. The spike's file and key are then deleted.
 */
export async function snapshotRestoreSpike(platform: UserDbPlatform, runtime = thisRuntime(platform)): Promise<string> {
  const keyLosses: string[] = [];
  const { db, uidHash, outcome } = await openUserDb(platform, SNAPSHOT_SPIKE_UID, 'sqlcipher', (reason) =>
    keyLosses.push(reason),
  );
  const savedBy =
    outcome === 'opened'
      ? db.getFirstSync<{ value: string }>('SELECT value FROM meta WHERE key = ?;', SAVED_BY_RUNTIME_KEY)
      : null;
  if (savedBy?.value === runtime) {
    // Kept, so the person can restart the app and run this step again.
    db.closeSync();
    throw new Error('saved in this same run: force-stop the app, reopen it, then run step 2');
  }
  try {
    if (outcome !== 'opened') {
      const losses = keyLosses.length > 0 ? `: ${keyLosses.join('; ')}` : '';
      throw new Error(`nothing to restore (${outcome}${losses}); run step 1 first`);
    }
    const row = db.getFirstSync<{ data: string }>(
      'SELECT data FROM apollo_snapshot WHERE document = ?;',
      SNAPSHOT_DOCUMENT,
    );
    if (row === null) throw new Error('the database opened but holds no snapshot');
    const cache = createCache();
    cache.writeQuery({ query: DIAGNOSTICS_QUERY, data: JSON.parse(row.data) as DiagnosticsQuery });
    const restored = cache.readQuery({ query: DIAGNOSTICS_QUERY });
    if (restored === null) throw new Error('Apollo could not read the restored snapshot');
    return `restored after a restart with the SecureStore key (Core ${restored.serverVersion})`;
  } finally {
    db.closeSync();
    await destroyUserDb(platform, uidHash);
  }
}

interface ProbeResult {
  status: number;
  code: string;
}

async function probe(graphqlUrl: string, query: string, headers: Record<string, string> = {}): Promise<ProbeResult> {
  const response = await fetch(graphqlUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ query }),
  });
  const body = (await response.json().catch(() => null)) as {
    errors?: { extensions?: { code?: string; extra?: { reason?: string } } }[];
  } | null;
  const extensions = body?.errors?.[0]?.extensions;
  const code = extensions
    ? `${extensions.code ?? 'no code'}${extensions.extra?.reason ? `/${extensions.extra.reason}` : ''}`
    : 'none';
  return { status: response.status, code };
}

/** Spike 7: which HTTP status Core uses for each kind of error (section 3, decision B19). */
export async function errorStatusSpike(graphqlUrl: string): Promise<string> {
  const results = await Promise.all([
    probe(graphqlUrl, '{ me { id } }').then((r) => ['no token', r] as const),
    probe(graphqlUrl, '{ me { id } }', { Authorization: 'Bearer not-a-token' }).then((r) => ['bad token', r] as const),
    probe(graphqlUrl, '{ noSuchField }').then((r) => ['invalid query', r] as const),
  ]);
  return results.map(([label, r]) => `${label}: HTTP ${r.status} ${r.code}`).join('\n');
}
