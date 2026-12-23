import { ApolloClient, ApolloLink } from '@apollo/client';
import { mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { createCache } from '../../../infrastructure/graphql/cache';
import { fakeUserDbPlatform } from '../../../test/fakeUserDbPlatform';
import { DIAGNOSTICS_QUERY } from '../api/diagnostics';
import { snapshotRestoreSpike, snapshotSaveSpike } from '../spikes';

/** A client whose cache already holds Core's answer, as it does once the screen has loaded. */
function clientWithDiagnostics(serverVersion: string): ApolloClient {
  const client = new ApolloClient({ cache: createCache(), link: ApolloLink.empty() });
  // Core's answer carries __typename (Apollo asks for it), so the saved snapshot does too.
  const answer = {
    __typename: 'Query' as const,
    serverVersion,
    publicConfig: { __typename: 'PublicConfig' as const, signInMethods: ['GUEST' as const] },
  };
  client.writeQuery({ query: DIAGNOSTICS_QUERY, data: answer });
  return client;
}

describe('spike 4 snapshot steps', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'snapshot-spike-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('restores the saved result after a restart, then deletes the spike database and key', async () => {
    const { platform, secrets } = fakeUserDbPlatform(dir);

    await expect(snapshotSaveSpike(clientWithDiagnostics('7.1.0'), platform, 'run-1')).resolves.toMatch(
      /^saved \(created\)/,
    );
    await expect(snapshotRestoreSpike(platform, 'run-2')).resolves.toContain('(Core 7.1.0)');

    expect(readdirSync(dir).filter((name) => name.endsWith('.db'))).toEqual([]);
    expect(secrets.size).toBe(0);
  });

  it('refuses to restore in the run that saved, and keeps the snapshot for after a restart', async () => {
    const { platform } = fakeUserDbPlatform(dir);
    await snapshotSaveSpike(clientWithDiagnostics('7.1.0'), platform, 'run-1');

    await expect(snapshotRestoreSpike(platform, 'run-1')).rejects.toThrow('saved in this same run');
    await expect(snapshotRestoreSpike(platform, 'run-2')).resolves.toContain('(Core 7.1.0)');
  });

  it('reports that step 1 has not run, and leaves nothing behind', async () => {
    const { platform, secrets } = fakeUserDbPlatform(dir);

    await expect(snapshotRestoreSpike(platform, 'run-2')).rejects.toThrow(
      'nothing to restore (created); run step 1 first',
    );

    expect(readdirSync(dir).filter((name) => name.endsWith('.db'))).toEqual([]);
    expect(secrets.size).toBe(0);
  });
});
