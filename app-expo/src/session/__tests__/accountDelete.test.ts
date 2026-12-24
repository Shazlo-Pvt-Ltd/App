import { createApolloClient } from '../../infrastructure/graphql/client';
import { AppError } from '../../infrastructure/graphql/errors';
import { runAccountDelete, runAccountProbe } from '../api/accountDelete';

type Reply = { status?: number; body: unknown } | 'network-failure';

function setup(replies: Reply[]) {
  const sent: string[] = [];
  const fetchFn = jest.fn(async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as { operationName: string };
    sent.push(body.operationName);
    const reply = replies.shift();
    if (reply === undefined) throw new Error('no reply left');
    if (reply === 'network-failure') throw new TypeError('Network request failed');
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  const onSignedOut = jest.fn();
  const client = createApolloClient({
    uri: 'http://core.test/graphql',
    expectedUid: 'uid-A',
    appVersion: '4.0.0',
    auth: {
      currentUid: () => 'uid-A',
      getIdToken: async () => 't',
      refreshIdToken: async () => undefined,
      getAppCheckToken: async () => null,
    },
    session: { ensureSession: jest.fn(async () => undefined), onSignedOut },
    newRequestId: () => 'r',
    persistedQueries: false,
    fetch: fetchFn as unknown as typeof fetch,
    random: () => 0,
  });
  return { client, sent, onSignedOut };
}
const ok = (data: unknown): Reply => ({ body: { data } });
const err = (code: string, extra: Record<string, unknown> = {}): Reply => ({
  body: { data: null, errors: [{ message: code, extensions: { code, extra } }] },
});

describe('runAccountDelete', () => {
  it('resolves when Core answers true', async () => {
    const { client, sent } = setup([ok({ accountDelete: true })]);
    await expect(runAccountDelete(client)).resolves.toBeUndefined();
    expect(sent).toEqual(['AccountDelete']);
  });
  it('rejects with an AppError on sign_in_stale', async () => {
    const { client } = setup([err('sign_in_stale')]);
    const e = await runAccountDelete(client).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe('sign_in_stale');
  });
  it('sends once on a network failure and rejects as network', async () => {
    const { client, sent } = setup(['network-failure', ok({ accountDelete: true })]);
    const e = await runAccountDelete(client).catch((x: unknown) => x);
    expect((e as AppError).kind).toBe('network');
    expect(sent).toEqual(['AccountDelete']);
  });
  it('rejects when Core answers false', async () => {
    const { client } = setup([ok({ accountDelete: false })]);
    await expect(runAccountDelete(client)).rejects.toThrow('accountDelete did not answer true');
  });
});

describe('runAccountProbe', () => {
  it('alive on an answer', async () => {
    const { client, sent } = setup([ok({ me: { __typename: 'Me', id: 'u1' } })]);
    await expect(runAccountProbe(client)).resolves.toBe('alive');
    expect(sent).toEqual(['AccountProbe']);
  });
  it.each(['revoked', 'account_deleted'])('gone on unauthenticated %s', async (reason) => {
    const { client } = setup([err('unauthenticated', { reason })]);
    await expect(runAccountProbe(client)).resolves.toBe('gone');
  });
  it('rethrows any other failure as an AppError', async () => {
    const { client } = setup([err('rate_limited'), err('rate_limited'), err('rate_limited'), err('validation_error')]);
    const e = await runAccountProbe(client).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe('validation_error');
  });
  it('never reads the cache', async () => {
    const { client, sent } = setup([
      ok({ me: { __typename: 'Me', id: 'u1' } }),
      ok({ me: { __typename: 'Me', id: 'u1' } }),
    ]);
    await runAccountProbe(client);
    await runAccountProbe(client);
    expect(sent).toEqual(['AccountProbe', 'AccountProbe']);
  });
});
