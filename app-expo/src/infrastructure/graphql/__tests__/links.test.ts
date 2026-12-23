/**
 * The link chain end to end, through a real ApolloClient and a fake fetch that plays Core.
 * Covers the P0 gate: single refresh, request id stable across retries, no recursion,
 * retries only where the policy allows, retry_after honoured, identity check before sending.
 */
import { gql } from '@apollo/client';

import { toAppError } from '../apolloErrors';
import { createApolloClient } from '../client';
import { StartSessionDocument } from '../gql/graphql';
import type { AuthPort, SessionCallbacks } from '../links';

/** HttpLink sends header names in lower case (HTTP header names are case-insensitive). */
interface Sent {
  operationName: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

type Reply = { status?: number; body: unknown } | 'network-failure';

function fakeCore(replies: Reply[]) {
  const sent: Sent[] = [];
  const fetchFn = jest.fn(async (_url: unknown, init?: { body?: unknown; headers?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as { operationName: string };
    sent.push({ operationName: body.operationName, headers: { ...(init?.headers as Record<string, string>) }, body });
    const reply = replies.shift();
    if (reply === undefined) throw new Error('fake Core: no reply left');
    if (reply === 'network-failure') throw new TypeError('Network request failed');
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { sent, fetchFn };
}

const ok = (data: unknown): Reply => ({ body: { data } });
const coreError = (code: string, extra: Record<string, unknown> = {}): Reply => ({
  body: { data: null, errors: [{ message: code, extensions: { code, extra } }] },
});

function fakeAuth(uid = 'uid-A') {
  let token = 'token-1';
  let currentUid: string | null = uid;
  const auth: AuthPort & { refreshes: number; switchTo(next: string | null): void } = {
    refreshes: 0,
    currentUid: () => currentUid,
    getIdToken: async () => token,
    refreshIdToken: async () => {
      auth.refreshes += 1;
      token = `token-${auth.refreshes + 1}`;
    },
    getAppCheckToken: async () => 'app-check-token',
    switchTo(next) {
      currentUid = next;
    },
  };
  return auth;
}

function setup(
  replies: Reply[],
  options: { auth?: ReturnType<typeof fakeAuth>; session?: Partial<SessionCallbacks>; persistedQueries?: boolean } = {},
) {
  const core = fakeCore(replies);
  const auth = options.auth ?? fakeAuth();
  const session: SessionCallbacks = {
    ensureSession: options.session?.ensureSession ?? jest.fn(async () => undefined),
    onSignedOut: options.session?.onSignedOut ?? jest.fn(),
  };
  let ids = 0;
  const client = createApolloClient({
    uri: 'http://core.test/graphql',
    expectedUid: 'uid-A',
    appVersion: '4.0.0',
    auth,
    session,
    newRequestId: () => `req-${++ids}`,
    persistedQueries: options.persistedQueries ?? false,
    fetch: core.fetchFn as unknown as typeof fetch,
    random: () => 0,
  });
  return { client, core, auth, session };
}

const ME = gql`
  query Me {
    me {
      id
      role
    }
  }
`;
const ACCOUNT_DELETE = gql`
  mutation AccountDelete {
    accountDelete
  }
`;
const CART_ADD = gql`
  mutation CartAdd($variantId: UUID!, $quantity: Int!) {
    cartAdd(variantId: $variantId, quantity: $quantity) {
      subtotalPaise
    }
  }
`;
const START_SESSION = gql`
  mutation StartSession {
    startSession {
      id
      role
    }
  }
`;

const meData = { me: { __typename: 'Me', id: 'm1', role: 'GUEST' } };

async function errorOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return toAppError(error);
  }
  throw new Error('expected the operation to fail');
}

describe('headers', () => {
  it('sends the token, request id, app version and App Check token', async () => {
    const { client, core } = setup([ok(meData)]);
    await client.query({ query: ME });
    expect(core.sent[0]?.headers).toMatchObject({
      authorization: 'Bearer token-1',
      'x-request-id': 'req-1',
      'x-app-version': '4.0.0',
      'x-firebase-appcheck': 'app-check-token',
    });
  });

  it('refuses to send when the signed-in user is not the one the client was made for', async () => {
    const auth = fakeAuth();
    auth.switchTo('uid-B');
    const { client, core } = setup([ok(meData)], { auth });
    const error = await errorOf(client.query({ query: ME }));
    expect(error.code).toBe('identity_changed');
    expect(core.fetchFn).not.toHaveBeenCalled();
  });
});

describe('auth recovery', () => {
  it('refreshes once on an expired token and retries with the new token and the same request id', async () => {
    const { client, core, auth } = setup([coreError('unauthenticated', { reason: 'expired' }), ok(meData)]);
    const result = await client.query({ query: ME });
    expect(result.data).toEqual(meData);
    expect(auth.refreshes).toBe(1);
    expect(core.sent.map((s) => s.headers.authorization)).toEqual(['Bearer token-1', 'Bearer token-2']);
    expect(core.sent.map((s) => s.headers['x-request-id'])).toEqual(['req-1', 'req-1']);
  });

  it('refreshes at most once per operation, then surfaces the error', async () => {
    const expired = coreError('unauthenticated', { reason: 'expired' });
    const { client, core, auth } = setup([expired, expired]);
    const error = await errorOf(client.query({ query: ME }));
    expect(error.authReason).toBe('expired');
    expect(auth.refreshes).toBe(1);
    expect(core.fetchFn).toHaveBeenCalledTimes(2);
  });

  it('starts a Core session on no_account, then retries once', async () => {
    const ensureSession = jest.fn(async () => undefined);
    const { client, core } = setup([coreError('unauthenticated', { reason: 'no_account' }), ok(meData)], {
      session: { ensureSession },
    });
    await client.query({ query: ME });
    expect(ensureSession).toHaveBeenCalledTimes(1);
    expect(core.fetchFn).toHaveBeenCalledTimes(2);
  });

  it('does not recover a request that is itself the session start (no recursion)', async () => {
    const ensureSession = jest.fn(async () => undefined);
    const { client } = setup([coreError('unauthenticated', { reason: 'no_account' })], { session: { ensureSession } });
    const error = await errorOf(client.mutate({ mutation: START_SESSION, context: { skipAuthRecovery: true } }));
    expect(error.authReason).toBe('no_account');
    expect(ensureSession).not.toHaveBeenCalled();
  });

  it('signs the person out on a revoked token and does not retry', async () => {
    const onSignedOut = jest.fn();
    const { client, core } = setup([coreError('unauthenticated', { reason: 'revoked' })], { session: { onSignedOut } });
    await errorOf(client.query({ query: ME }));
    expect(onSignedOut).toHaveBeenCalledWith('revoked');
    expect(core.fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('retries', () => {
  it('waits out rate_limited and retries a query', async () => {
    const { client, core } = setup([coreError('rate_limited', { retry_after: 0 }), ok(meData)]);
    const result = await client.query({ query: ME });
    expect(result.data).toEqual(meData);
    expect(core.fetchFn).toHaveBeenCalledTimes(2);
  });

  it('retries a query after network failures, at most four attempts in total', async () => {
    const { client, core } = setup([
      'network-failure',
      'network-failure',
      'network-failure',
      'network-failure',
      ok(meData),
    ]);
    const error = await errorOf(client.query({ query: ME }));
    expect(error.kind).toBe('network');
    expect(core.fetchFn).toHaveBeenCalledTimes(4);
  });

  it('never resends a mutation that is unsafe to repeat when its outcome is unknown', async () => {
    const { client, core } = setup(['network-failure', ok({ accountDelete: true })]);
    const error = await errorOf(client.mutate({ mutation: ACCOUNT_DELETE }));
    expect(error.kind).toBe('network');
    expect(core.fetchFn).toHaveBeenCalledTimes(1);
  });

  it('does not resend cartAdd after a network failure, because the add may already have happened', async () => {
    const { client, core } = setup(['network-failure', ok({ cartAdd: { __typename: 'Cart', subtotalPaise: 100 } })]);
    const error = await errorOf(client.mutate({ mutation: CART_ADD, variables: { variantId: 'v1', quantity: 1 } }));
    expect(error.kind).toBe('network');
    expect(core.fetchFn).toHaveBeenCalledTimes(1);
  });

  it('resends cartAdd after rate_limited, because Core refused before doing anything', async () => {
    const added = { cartAdd: { __typename: 'Cart', subtotalPaise: 100 } };
    const { client, core } = setup([coreError('rate_limited', { retry_after: 0 }), ok(added)]);
    const result = await client.mutate({ mutation: CART_ADD, variables: { variantId: 'v1', quantity: 1 } });
    expect(result.data).toEqual(added);
    expect(core.fetchFn).toHaveBeenCalledTimes(2);
  });

  it('resends a mutation that Core makes safe to repeat', async () => {
    const started = { startSession: { __typename: 'Me', id: 'm1', role: 'GUEST' } };
    const { client, core } = setup(['network-failure', ok(started)]);
    const result = await client.mutate({ mutation: START_SESSION });
    expect(result.data).toEqual(started);
    expect(core.fetchFn).toHaveBeenCalledTimes(2);
  });

  it('never retries a business error', async () => {
    const { client, core } = setup([coreError('validation_error'), ok(meData)]);
    const error = await errorOf(client.query({ query: ME }));
    expect(error.code).toBe('validation_error');
    expect(core.fetchFn).toHaveBeenCalledTimes(1);
  });

  it('decodes Core errors sent with HTTP 400', async () => {
    const { client } = setup([
      { status: 400, body: { errors: [{ message: 'x', extensions: { code: 'signup_required', extra: {} } }] } },
    ]);
    const error = await errorOf(client.query({ query: ME }));
    expect(error.code).toBe('signup_required');
  });
});

describe('persisted queries (ADR 0011)', () => {
  const started = { __typename: 'Mutation', startSession: { __typename: 'Me', id: 'm1', role: 'GUEST' } };
  const startSessionId = (StartSessionDocument as { __meta__?: { hash?: string } }).__meta__?.hash;
  const on = { persistedQueries: true };

  it("sends the document's id and never its text", async () => {
    const { client, core } = setup([ok(started)], on);
    const result = await client.mutate({ mutation: StartSessionDocument });
    expect(result.data).toEqual(started);
    expect(startSessionId).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(core.sent[0]?.body).toMatchObject({
      operationName: 'StartSession',
      extensions: { persistedQuery: { version: 1, sha256Hash: startSessionId } },
    });
    expect(core.sent[0]?.body).not.toHaveProperty('query');
  });

  it('sends the text and no id when they are off, for a Core that does not have the list', async () => {
    const { client, core } = setup([ok(started)]);
    await client.mutate({ mutation: StartSessionDocument });
    expect(core.sent[0]?.body.query).toContain('mutation StartSession');
    expect(core.sent[0]?.body).not.toHaveProperty('extensions.persistedQuery');
  });

  it('sends the id again on a retry, still without the text', async () => {
    const { client, core } = setup(['network-failure', ok(started)], on);
    await client.mutate({ mutation: StartSessionDocument });
    expect(core.sent).toHaveLength(2);
    expect(core.sent[1]?.body).toMatchObject({ extensions: { persistedQuery: { sha256Hash: startSessionId } } });
    expect(core.sent[1]?.body).not.toHaveProperty('query');
  });

  it.each([
    'persisted_query_not_found',
    // The codes Apollo's link answers by sending the text: this app must not.
    'PERSISTED_QUERY_NOT_FOUND',
    'PERSISTED_QUERY_NOT_SUPPORTED',
  ])('fails on %s without asking again or falling back to the text', async (code) => {
    const { client, core } = setup([coreError(code), ok(started), ok(started)], on);
    const error = await errorOf(client.mutate({ mutation: StartSessionDocument }));
    expect(error.code).toBe(code);
    expect(core.sent).toHaveLength(1);

    // And ids stay on for the next request.
    await client.mutate({ mutation: StartSessionDocument });
    expect(core.sent[1]?.body).not.toHaveProperty('query');
  });

  it('refuses to send a document that is not on the list, on the phone', async () => {
    const { client, core } = setup([ok(meData)], on);
    const error = await errorOf(client.query({ query: ME }));
    expect(error).toMatchObject({ kind: 'local', code: 'document_not_listed' });
    expect(core.fetchFn).not.toHaveBeenCalled();
  });
});
