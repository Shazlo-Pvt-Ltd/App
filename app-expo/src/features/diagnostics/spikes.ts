/**
 * The P0 device spikes (architecture section 17) that can run inside the app. Each returns a
 * short result to read off the screen, or throws with the reason it failed.
 *
 * Spikes 1 (the build itself), 6 (Play upload) and 9 (installing over the live app) happen
 * outside the app; spike 5 (swipe at 60 fps) is the drag card on the diagnostics screen.
 */
import type { ApolloClient } from '@apollo/client';

import { currentFirebaseUid, signInAnonymously, signInWithGoogleIdToken } from '../../infrastructure/firebase/firebase';
import { getGoogleIdToken } from '../../infrastructure/firebase/google';
import type { AuthPort } from '../../infrastructure/graphql/links';
import { databaseFileName, destroyUserDb, openUserDb, type UserDbPlatform } from '../../infrastructure/storage/userDb';
import { DIAGNOSTICS_START_SESSION } from './api/diagnostics';

/** Spike 2: anonymous sign-in, then Core creates (or finds) the guest row. */
export async function guestSessionSpike(client: ApolloClient): Promise<string> {
  const uid = currentFirebaseUid() ?? (await signInAnonymously());
  const { data } = await client.mutate({ mutation: DIAGNOSTICS_START_SESSION });
  if (!data) throw new Error('startSession returned no data');
  return `uid ${uid.slice(0, 6)}…, Core role ${data.startSession.role}`;
}

/** Spike 2: Google sign-in through Firebase, then Core's session. */
export async function googleSessionSpike(client: ApolloClient): Promise<string> {
  const idToken = await getGoogleIdToken();
  if (idToken === null) return 'cancelled by the person';
  const uid = await signInWithGoogleIdToken(idToken);
  const { data } = await client.mutate({ mutation: DIAGNOSTICS_START_SESSION });
  return `uid ${uid.slice(0, 6)}…, Core role ${data?.startSession.role ?? 'unknown'}`;
}

/** Spike 3: the provider hands out an App Check token. */
export async function appCheckSpike(auth: AuthPort): Promise<string> {
  const token = await auth.getAppCheckToken();
  if (token === null) throw new Error('no App Check token (see the logged warning)');
  return `token received (${token.length} characters)`;
}

/** Spike 8: a forced refresh yields a different, working ID token. */
export async function tokenRefreshSpike(auth: AuthPort): Promise<string> {
  const before = await auth.getIdToken();
  if (before === null) throw new Error('sign in first (run the guest spike)');
  await auth.refreshIdToken();
  const after = await auth.getIdToken();
  if (after === null || after === before) throw new Error('the token did not change after a forced refresh');
  return 'new token after forced refresh';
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
