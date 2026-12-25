import { AppError } from '../../infrastructure/graphql/errors';
import { IdentityDeletedError } from '../deleteAccountFailure';
import type { BootFailure, Role } from '../domain/session';
import { createSessionLifecycle, type LifecycleDeps } from '../sessionLifecycle';

interface FakeClient {
  uid: string | null;
  stopped: boolean;
  stop(): void;
}

/** A Firebase and Core that the test controls. */
function setup(overrides: Partial<LifecycleDeps<FakeClient>> = {}) {
  const calls: string[] = [];
  const clients: FakeClient[] = [];
  const fake = {
    uid: null as string | null,
    role: 'GUEST' as Role,
    anonymousUid: 'guest-1',
  };

  const deps: LifecycleDeps<FakeClient> = {
    currentUid: () => fake.uid,
    signInAnonymously: async () => {
      calls.push('signInAnonymously');
      fake.uid = fake.anonymousUid;
      return fake.uid;
    },
    signOut: async () => {
      calls.push('signOut');
      fake.uid = null;
    },
    createClient: (uid) => {
      const client: FakeClient = {
        uid,
        stopped: false,
        stop() {
          this.stopped = true;
        },
      };
      clients.push(client);
      calls.push(`createClient:${uid ?? 'none'}`);
      return client;
    },
    startSession: async (client) => {
      calls.push(`startSession:${client.uid ?? 'none'}`);
      return fake.role;
    },
    classifyFailure: (): BootFailure => 'service_unavailable',
    log: { warn: jest.fn(), error: jest.fn() },
    ...overrides,
  };
  return { lifecycle: createSessionLifecycle(deps), fake, calls, clients, deps };
}

describe('starting up', () => {
  it('begins initializing, with a client that has no identity yet', () => {
    const { lifecycle, clients } = setup();
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'initializing' });
    expect(lifecycle.getSnapshot().client).toBe(clients[0]);
    expect(clients[0]?.uid).toBeNull();
  });

  it('signs in anonymously when nobody is signed in, then asks Core for the session', async () => {
    const { lifecycle, calls } = setup();
    await lifecycle.start();
    expect(calls).toEqual(['createClient:none', 'signInAnonymously', 'createClient:guest-1', 'startSession:guest-1']);
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
  });

  it('keeps an existing Firebase user instead of signing in again', async () => {
    const { lifecycle, fake, calls } = setup();
    fake.uid = 'u7';
    fake.role = 'CUSTOMER';
    await lifecycle.start();
    expect(calls).not.toContain('signInAnonymously');
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'u7' });
  });

  it("stops the client with no identity when the person's own client takes over", async () => {
    const { lifecycle, clients } = setup();
    await lifecycle.start();
    expect(clients[0]?.stopped).toBe(true);
    expect(lifecycle.getSnapshot().client).toBe(clients[1]);
    expect(clients[1]?.uid).toBe('guest-1');
  });

  it('shares one start when it is called twice at once', async () => {
    const { lifecycle, calls } = setup();
    await Promise.all([lifecycle.start(), lifecycle.start()]);
    expect(calls.filter((call) => call === 'signInAnonymously')).toHaveLength(1);
    expect(calls.filter((call) => call.startsWith('startSession'))).toHaveLength(1);
  });

  it('does nothing when it is already running as a guest', async () => {
    const { lifecycle, calls } = setup();
    await lifecycle.start();
    const before = calls.length;
    await lifecycle.start();
    expect(calls).toHaveLength(before);
  });
});

describe('when starting fails', () => {
  it.each<BootFailure>(['offline', 'service_unavailable'])(
    'shows %s as an error, without signing anyone out',
    async (failure) => {
      const { lifecycle, fake, calls } = setup({
        startSession: async () => {
          throw new Error('down');
        },
        classifyFailure: () => failure,
      });
      fake.uid = 'u1';
      await lifecycle.start();
      expect(lifecycle.getSnapshot().state).toEqual({ status: 'error', failure });
      expect(calls).not.toContain('signOut');
    },
  );

  it('reports a failed anonymous sign-in as an error too', async () => {
    const { lifecycle } = setup({
      signInAnonymously: async () => {
        throw new Error('no network');
      },
      classifyFailure: () => 'offline',
    });
    await lifecycle.start();
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'error', failure: 'offline' });
  });

  it('tries again from the error state and recovers', async () => {
    let attempts = 0;
    const { lifecycle, fake } = setup({
      startSession: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('down');
        return 'GUEST';
      },
    });
    fake.uid = 'u1';
    await lifecycle.start();
    expect(lifecycle.getSnapshot().state.status).toBe('error');
    await lifecycle.start();
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'u1' });
  });
});

describe('retrying a start that failed', () => {
  /** Core refuses to start a session until the test says it is up. */
  function setupDown() {
    const core = { up: false };
    const context = setup({
      startSession: async (client) => {
        context.calls.push(`startSession:${client.uid ?? 'none'}`);
        if (!core.up) throw new Error('no network');
        return 'GUEST';
      },
      classifyFailure: () => 'offline',
    });
    return { ...context, core };
  }

  it('starts over from the error state, one run at a time', async () => {
    const { lifecycle, calls, core } = setupDown();
    await lifecycle.start();
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'error', failure: 'offline' });

    core.up = true;
    calls.length = 0;
    await Promise.all([lifecycle.retryStart(), lifecycle.retryStart(), lifecycle.start()]);
    expect(calls).toEqual(['createClient:guest-1', 'startSession:guest-1']);
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
  });

  it('asks Core once per retry and then waits for the next one, still in the error state', async () => {
    const { lifecycle, calls } = setupDown();
    await lifecycle.start();
    calls.length = 0;
    await lifecycle.retryStart();
    expect(calls.filter((call) => call.startsWith('startSession'))).toHaveLength(1);
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'error', failure: 'offline' });
  });

  it('does nothing once a session runs', async () => {
    const { lifecycle, calls } = setup();
    await lifecycle.start();
    calls.length = 0;
    await lifecycle.retryStart();
    expect(calls).toEqual([]);
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
  });

  it("does not start a guest while a deleted identity's data is still being removed", async () => {
    let removed: () => void = () => undefined;
    const { lifecycle, fake, calls } = setup({
      destroyUserData: () => new Promise<void>((resolve) => (removed = resolve)),
    });
    fake.uid = 'u1';
    fake.role = 'CUSTOMER';
    await lifecycle.start();
    const leaving = lifecycle.leave('revoked');
    await new Promise((resolve) => setImmediate(resolve));
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'unauthenticated' });

    await lifecycle.retryStart();
    expect(calls).not.toContain('signInAnonymously');
    fake.role = 'GUEST';
    removed();
    await leaving;
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
  });
});

describe('ensuring the session', () => {
  it('runs startSession again for the current client, and shares one call', async () => {
    const { lifecycle, fake, calls } = setup();
    fake.uid = 'u1';
    await lifecycle.start();
    calls.length = 0;
    await Promise.all([lifecycle.ensureSession(), lifecycle.ensureSession()]);
    expect(calls).toEqual(['startSession:u1']);
  });

  it('lets the failure reach the request that asked', async () => {
    let fail = false;
    const { lifecycle, fake } = setup({
      startSession: async () => {
        if (fail) throw new Error('down');
        return 'GUEST';
      },
    });
    fake.uid = 'u1';
    await lifecycle.start();
    fail = true;
    await expect(lifecycle.ensureSession()).rejects.toThrow('down');
  });
});

describe('leaving', () => {
  async function started(role: Role = 'CUSTOMER') {
    const context = setup();
    context.fake.uid = 'u1';
    context.fake.role = role;
    await context.lifecycle.start();
    context.calls.length = 0;
    return context;
  }

  it.each(['sign_out', 'revoked', 'account_deleted'] as const)(
    'after %s: stops the client, signs out, and starts a fresh guest',
    async (reason) => {
      const { lifecycle, fake, calls, clients } = await started();
      const previous = lifecycle.getSnapshot().client;
      fake.anonymousUid = 'guest-2';
      fake.role = 'GUEST';

      await lifecycle.leave(reason);

      expect(previous.stopped).toBe(true);
      expect(calls).toEqual([
        'createClient:none',
        'signOut',
        'signInAnonymously',
        'createClient:guest-2',
        'startSession:guest-2',
      ]);
      expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-2' });
      expect(clients.at(-1)?.uid).toBe('guest-2');
    },
  );

  it('drops the old identity from memory before signing out', async () => {
    const { lifecycle, calls } = await started();
    const seen: string[] = [];
    lifecycle.subscribe(() => {
      const { state, client } = lifecycle.getSnapshot();
      seen.push(`${state.status}:${client.uid ?? 'none'}`);
    });
    await lifecycle.leave('sign_out');
    // The first thing anyone sees while leaving is a client that holds nobody's data.
    expect(seen[0]).toBe('leaving:u1');
    expect(seen).toContain('leaving:none');
    expect(calls.indexOf('createClient:none')).toBeLessThan(calls.indexOf('signOut'));
  });

  it('keeps the first reason when a second refusal arrives at the same time', async () => {
    const { lifecycle, calls } = await started();
    await Promise.all([lifecycle.leave('revoked'), lifecycle.leave('account_deleted')]);
    expect(calls.filter((call) => call === 'signOut')).toHaveLength(1);
  });

  it('is refused when there is nobody to leave', async () => {
    const { lifecycle, calls, deps } = setup({
      startSession: async () => {
        throw new Error('down');
      },
    });
    await lifecycle.start();
    calls.length = 0;
    await lifecycle.leave('sign_out');
    expect(calls).toEqual([]);
    expect(deps.log.warn).toHaveBeenCalled();
  });

  it('is not left stuck in leaving when Firebase sign-out fails; it says so and starts again', async () => {
    const { lifecycle, fake, deps } = setup({ signOut: jest.fn().mockRejectedValue(new Error('storage')) });
    fake.uid = 'u1';
    fake.role = 'CUSTOMER';
    await lifecycle.start();

    await lifecycle.leave('sign_out');

    expect(deps.log.error).toHaveBeenCalledWith('Sign-out failed', expect.anything());
    // Firebase still holds u1, so the person is not silently someone else.
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'u1' });
  });
});

describe('switching account', () => {
  /** A guest, ready to sign in to an existing account `u9` that Core knows as a customer. */
  async function guestAtSignIn() {
    const context = setup();
    await context.lifecycle.start();
    context.calls.length = 0;
    const signIn = jest.fn(async () => {
      context.calls.push('signIn');
      context.fake.uid = 'u9';
      context.fake.role = 'CUSTOMER';
      return 'u9';
    });
    return { ...context, signIn };
  }

  it('drops the guest from memory, signs in, then starts the account as a customer', async () => {
    const { lifecycle, calls, signIn } = await guestAtSignIn();
    const guestClient = lifecycle.getSnapshot().client;

    await lifecycle.switchAccount(signIn);

    expect(guestClient.stopped).toBe(true);
    expect(calls).toEqual(['createClient:none', 'signIn', 'createClient:u9', 'startSession:u9']);
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'u9' });
  });

  it('never signs out of Firebase: signing in replaces the guest', async () => {
    const { lifecycle, calls, signIn } = await guestAtSignIn();
    await lifecycle.switchAccount(signIn);
    expect(calls).not.toContain('signOut');
  });

  it('takes no new actions while the sign-in is in progress', async () => {
    const { lifecycle } = await guestAtSignIn();
    let during = '';
    await lifecycle.switchAccount(async () => {
      during = lifecycle.getSnapshot().state.status;
      return 'u9';
    });
    expect(during).toBe('leaving');
  });

  it('returns to the same guest and passes the error on when the sign-in fails', async () => {
    const { lifecycle, calls } = await guestAtSignIn();
    const wrongPassword = new Error('auth/invalid-credential');

    await expect(
      lifecycle.switchAccount(async () => {
        throw wrongPassword;
      }),
    ).rejects.toBe(wrongPassword);

    // Firebase still holds the guest, so the guest is the one who starts again.
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
    expect(calls).not.toContain('signOut');
  });

  it('refuses when there is no identity to switch from', async () => {
    const { lifecycle, calls } = setup();
    const signIn = jest.fn();
    await expect(lifecycle.switchAccount(signIn)).rejects.toThrow('Cannot switch account');
    expect(signIn).not.toHaveBeenCalled();
    expect(calls).toEqual(['createClient:none']);
  });

  async function guestWithData() {
    const destroyed: { uid: string; status: string }[] = [];
    const context = setup({
      destroyUserData: async (uid) => {
        // The state has left the guest by now, so their database is closed.
        destroyed.push({ uid, status: context.lifecycle.getSnapshot().state.status });
      },
    });
    await context.lifecycle.start();
    return { ...context, destroyed };
  }

  it("deletes the abandoned guest's data once another account is signed in (ADR 0009)", async () => {
    const { lifecycle, fake, destroyed } = await guestWithData();
    await lifecycle.switchAccount(async () => {
      fake.uid = 'u9';
      fake.role = 'CUSTOMER';
    });
    expect(destroyed).toEqual([{ uid: 'guest-1', status: 'initializing' }]);
  });

  it('deletes it too when a guest who had started signing up signs in to another account', async () => {
    const { lifecycle, fake, destroyed } = await guestWithData();
    lifecycle.startUpgrade();
    await lifecycle.switchAccount(async () => {
      fake.uid = 'u9';
      fake.role = 'CUSTOMER';
    });
    expect(destroyed.map((entry) => entry.uid)).toEqual(['guest-1']);
  });

  it("keeps the guest's data when the sign-in fails, or signs in to the same user", async () => {
    const { lifecycle, destroyed } = await guestWithData();
    await expect(
      lifecycle.switchAccount(async () => {
        throw new Error('auth/invalid-credential');
      }),
    ).rejects.toThrow();
    await lifecycle.switchAccount(async () => undefined);
    expect(destroyed).toEqual([]);
  });

  it("keeps a customer's data for the next time they sign in", async () => {
    const { lifecycle, fake, destroyed } = await guestWithData();
    await lifecycle.switchAccount(async () => {
      fake.uid = 'u9';
      fake.role = 'CUSTOMER';
    });
    destroyed.length = 0;
    await lifecycle.switchAccount(async () => void (fake.uid = 'u10'));
    expect(destroyed).toEqual([]);
  });

  it('refuses a second switch while one is running', async () => {
    const { lifecycle, signIn } = await guestAtSignIn();
    const first = lifecycle.switchAccount(signIn);
    await expect(lifecycle.switchAccount(signIn)).rejects.toThrow('Cannot switch account');
    await first;
    expect(signIn).toHaveBeenCalledTimes(1);
  });
});

describe('upgrading a guest', () => {
  async function startedGuest() {
    const context = setup();
    await context.lifecycle.start();
    return context;
  }

  it('goes guest, upgrading, customer on the same uid and the same client', async () => {
    const { lifecycle } = await startedGuest();
    const client = lifecycle.getSnapshot().client;

    expect(lifecycle.startUpgrade()).toBe(true);
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'upgrading', uid: 'guest-1' });
    lifecycle.finishUpgrade();

    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'guest-1' });
    expect(lifecycle.getSnapshot().client).toBe(client);
  });

  it('goes back to the guest when the person gives up', async () => {
    const { lifecycle } = await startedGuest();
    lifecycle.startUpgrade();
    lifecycle.abandonUpgrade();
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
  });

  it('refuses to start from anything but a guest, and says so', async () => {
    const { lifecycle, fake, deps } = setup();
    fake.uid = 'u1';
    fake.role = 'CUSTOMER';
    await lifecycle.start();
    expect(lifecycle.startUpgrade()).toBe(false);
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'u1' });
    expect(deps.log.warn).toHaveBeenCalled();
  });
});

describe('listeners', () => {
  it('tells subscribers about each change, and stops after unsubscribing', async () => {
    const { lifecycle } = setup();
    const listener = jest.fn();
    const unsubscribe = lifecycle.subscribe(listener);
    await lifecycle.start();
    expect(listener).toHaveBeenCalled();
    const count = listener.mock.calls.length;
    unsubscribe();
    await lifecycle.leave('sign_out');
    expect(listener).toHaveBeenCalledTimes(count);
  });

  it('hands out the same snapshot until something changes', () => {
    const { lifecycle } = setup();
    expect(lifecycle.getSnapshot()).toBe(lifecycle.getSnapshot());
  });
});

describe('sending what is queued before leaving', () => {
  it("sends at sign-out with the leaving identity's client still in place", async () => {
    let clientAtSend: { uid: string | null; stopped: boolean } | undefined;
    const ctx = setup({
      beforeLeave: async () => {
        const { uid, stopped } = ctx.lifecycle.getSnapshot().client;
        clientAtSend = { uid, stopped };
        ctx.calls.push('beforeLeave');
      },
    });
    ctx.fake.uid = 'u1';
    ctx.fake.role = 'CUSTOMER';
    await ctx.lifecycle.start();
    await ctx.lifecycle.leave('sign_out');
    expect(clientAtSend?.uid).toBe('u1');
    expect(clientAtSend?.stopped).toBe(false);
    expect(ctx.calls.indexOf('beforeLeave')).toBeLessThan(ctx.calls.indexOf('signOut'));
  });

  it('sends before an account switch signs in to the other account', async () => {
    const ctx = setup({ beforeLeave: async () => void ctx.calls.push('beforeLeave') });
    await ctx.lifecycle.start();
    await ctx.lifecycle.switchAccount(async () => {
      ctx.calls.push('signIn');
      ctx.fake.uid = 'u2';
    });
    expect(ctx.calls.indexOf('beforeLeave')).toBeLessThan(ctx.calls.indexOf('signIn'));
  });

  it('does not try to send for an identity Core revoked', async () => {
    const beforeLeave = jest.fn(() => Promise.resolve());
    const { lifecycle } = setup({ beforeLeave });
    await lifecycle.start();
    await lifecycle.leave('revoked');
    expect(beforeLeave).not.toHaveBeenCalled();
  });

  it('waits at most three seconds, then leaves anyway and says so', async () => {
    jest.useFakeTimers();
    try {
      const { lifecycle, deps, calls } = setup({ beforeLeave: () => new Promise<void>(() => undefined) });
      const started = lifecycle.start();
      await jest.advanceTimersByTimeAsync(0);
      await started;
      const leaving = lifecycle.leave('sign_out');
      await jest.advanceTimersByTimeAsync(2_999);
      expect(calls).not.toContain('signOut');
      await jest.advanceTimersByTimeAsync(1);
      await leaving;
      expect(calls).toContain('signOut');
      expect(deps.log.warn).toHaveBeenCalledWith('Leaving before queued work was sent');
    } finally {
      jest.useRealTimers();
    }
  });

  it('leaves even when sending fails, and says so', async () => {
    const { lifecycle, deps, calls } = setup({ beforeLeave: () => Promise.reject(new Error('offline')) });
    await lifecycle.start();
    await lifecycle.leave('sign_out');
    expect(calls).toContain('signOut');
    expect(deps.log.warn).toHaveBeenCalledWith('Sending before leaving failed', { message: 'offline' });
  });
});

/** Core's answer to a token whose account was deleted. */
const deletedIdentity = (reason: 'revoked' | 'account_deleted' = 'account_deleted') =>
  new AppError({ kind: 'core', code: 'unauthenticated', message: 'deleted', extra: { reason } });

describe('deleting the account', () => {
  /** A customer `u1`, with every deletion step recorded in `calls`. */
  async function customer(overrides: Partial<LifecycleDeps<FakeClient>> = {}) {
    const ctx = setup({
      destroyUserData: jest.fn(async (uid: string) => {
        ctx.calls.push(`destroy:${uid}:${ctx.lifecycle.getSnapshot().state.status}`);
      }),
      beforeLeave: jest.fn(async () => undefined),
      ...overrides,
    });
    ctx.fake.uid = 'u1';
    ctx.fake.role = 'CUSTOMER';
    await ctx.lifecycle.start();
    ctx.calls.length = 0;
    ctx.fake.anonymousUid = 'guest-2';
    ctx.fake.role = 'GUEST';
    return ctx;
  }

  it('begins from customer: leaving for the deletion, with the same client, and sends nothing', async () => {
    const { lifecycle, deps, calls } = await customer();
    const client = lifecycle.getSnapshot().client;

    expect(lifecycle.beginDeletion()).toBe(true);

    expect(lifecycle.getSnapshot().state).toEqual({ status: 'leaving', uid: 'u1', reason: 'deletion' });
    expect(lifecycle.getSnapshot().client).toBe(client);
    expect(client.stopped).toBe(false);
    expect(deps.beforeLeave).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('does not begin for a guest, and says so', async () => {
    const { lifecycle, deps } = setup();
    await lifecycle.start();
    expect(lifecycle.beginDeletion()).toBe(false);
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
    expect(deps.log.warn).toHaveBeenCalledWith('Session event refused', { event: 'begin_deletion', state: 'guest' });
  });

  it('calls it off: the same customer again, on the same client', async () => {
    const { lifecycle, calls } = await customer();
    const client = lifecycle.getSnapshot().client;
    lifecycle.beginDeletion();

    lifecycle.abortDeletion();

    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'u1' });
    expect(lifecycle.getSnapshot().client).toBe(client);
    expect(client.stopped).toBe(false);
    expect(calls).toEqual([]);
  });

  it('has nothing to call off or finish when no deletion is running', async () => {
    const { lifecycle, deps, calls } = await customer();
    lifecycle.abortDeletion();
    await lifecycle.finishDeletion();
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'u1' });
    expect(calls).toEqual([]);
    expect(deps.log.warn).toHaveBeenCalledWith('Session event refused', {
      event: 'finish_deletion',
      state: 'customer',
    });
  });

  it('finishes: stops the client, signs out, ends signed out, then deletes what the phone kept for the uid', async () => {
    const { lifecycle, calls, deps } = await customer();
    const client = lifecycle.getSnapshot().client;
    lifecycle.beginDeletion();

    await lifecycle.finishDeletion();

    expect(client.stopped).toBe(true);
    expect(calls.slice(0, 3)).toEqual(['createClient:none', 'signOut', 'destroy:u1:unauthenticated']);
    expect(deps.destroyUserData).toHaveBeenCalledTimes(1);
    expect(deps.beforeLeave).not.toHaveBeenCalled();
  });

  it("resolves as soon as the data is gone, without waiting for the fresh guest's session", async () => {
    let answerGuest: ((role: Role) => void) | undefined;
    const asked: string[] = [];
    const ctx = await customer({
      startSession: (client) => {
        asked.push(client.uid ?? 'none');
        // The fresh guest's session does not answer until the test says so.
        return client.uid === 'u1'
          ? Promise.resolve('CUSTOMER')
          : new Promise<Role>((resolve) => (answerGuest = resolve));
      },
    });
    ctx.lifecycle.beginDeletion();

    await ctx.lifecycle.finishDeletion();
    expect(ctx.calls).toContain('destroy:u1:unauthenticated');
    expect(ctx.lifecycle.getSnapshot().state).toEqual({ status: 'initializing' });

    await waitForCall(asked, 'guest-2');
    expect(ctx.lifecycle.getSnapshot().state).toEqual({ status: 'initializing' });
    answerGuest?.('GUEST');
    await waitForState(ctx.lifecycle, 'guest');
    expect(ctx.lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-2' });
  });

  it('still starts the guest when deleting the data fails, and says so', async () => {
    const { lifecycle, deps } = await customer({
      destroyUserData: jest.fn(async () => {
        throw new Error('disk');
      }),
    });
    lifecycle.beginDeletion();

    await lifecycle.finishDeletion();
    await waitForState(lifecycle, 'guest');

    expect(deps.log.error).toHaveBeenCalledWith('Deleting the data kept for an identity failed', { message: 'disk' });
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-2' });
  });

  it('still finishes when signing out fails, and says so', async () => {
    const { lifecycle, deps, calls } = await customer({ signOut: jest.fn().mockRejectedValue(new Error('storage')) });
    lifecycle.beginDeletion();
    await lifecycle.finishDeletion();
    expect(deps.log.error).toHaveBeenCalledWith('Sign-out failed', { message: 'storage' });
    expect(calls).toContain('destroy:u1:unauthenticated');
  });

  it('starts no second sequence when Core refuses a request that was in flight', async () => {
    const { lifecycle, calls } = await customer();
    lifecycle.beginDeletion();

    await lifecycle.leave('revoked');
    await lifecycle.leave('account_deleted', 'u1');

    expect(lifecycle.getSnapshot().state).toEqual({ status: 'leaving', uid: 'u1', reason: 'deletion' });
    expect(calls).toEqual([]);
  });
});

describe('a refusal that comes late', () => {
  it("never signs out whoever is here now: a late `revoked` for the deleted identity's client is ignored", async () => {
    const { lifecycle, calls, deps } = setup();
    await lifecycle.start();
    calls.length = 0;

    await lifecycle.leave('revoked', 'old-uid');

    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
    expect(calls).toEqual([]);
    // The reason only: no uid in the log.
    expect(deps.log.warn).toHaveBeenCalledWith('Leave for an identity no longer signed in ignored', {
      reason: 'revoked',
    });
  });

  it('is ignored while nobody is signed in', async () => {
    const { lifecycle, calls, deps } = setup();
    await lifecycle.leave('account_deleted', 'old-uid');
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'initializing' });
    expect(calls).toEqual(['createClient:none']);
    expect(deps.log.warn).toHaveBeenCalledWith('Leave for an identity no longer signed in ignored', {
      reason: 'account_deleted',
    });
  });
});

describe('Core refusing the identity signed in now', () => {
  async function customerWithData() {
    const ctx = setup({
      destroyUserData: jest.fn(async (uid: string) => {
        ctx.calls.push(`destroy:${uid}:${ctx.lifecycle.getSnapshot().state.status}`);
      }),
    });
    ctx.fake.uid = 'u1';
    ctx.fake.role = 'CUSTOMER';
    await ctx.lifecycle.start();
    ctx.calls.length = 0;
    ctx.fake.anonymousUid = 'guest-2';
    ctx.fake.role = 'GUEST';
    return ctx;
  }

  it.each(['revoked', 'account_deleted'] as const)(
    'after %s for its own client: signs out, then deletes its data before the fresh guest starts',
    async (reason) => {
      const { lifecycle, calls } = await customerWithData();
      await lifecycle.leave(reason, 'u1');
      expect(calls).toEqual([
        'createClient:none',
        'signOut',
        'destroy:u1:unauthenticated',
        'signInAnonymously',
        'createClient:guest-2',
        'startSession:guest-2',
      ]);
      expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-2' });
    },
  );

  it('keeps the data at a plain sign-out: the person may come back', async () => {
    const { lifecycle, deps } = await customerWithData();
    await lifecycle.leave('sign_out');
    expect(deps.destroyUserData).not.toHaveBeenCalled();
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-2' });
  });
});

describe('starting with an identity whose account was deleted', () => {
  /** Core refuses `deleted` as deleted; anyone else starts normally. */
  function refusing(deleted: string, overrides: Partial<LifecycleDeps<FakeClient>> = {}) {
    const ctx = setup({
      startSession: async (client) => {
        ctx.calls.push(`startSession:${client.uid ?? 'none'}`);
        if (client.uid === deleted) throw deletedIdentity();
        return ctx.fake.role;
      },
      destroyUserData: jest.fn(async (uid: string) => void ctx.calls.push(`destroy:${uid}`)),
      ...overrides,
    });
    return ctx;
  }

  it.each(['revoked', 'account_deleted'] as const)(
    'after %s: signs it out, deletes its data and starts a fresh guest, not the error screen',
    async (reason) => {
      const ctx = setup({
        startSession: async (client) => {
          ctx.calls.push(`startSession:${client.uid ?? 'none'}`);
          if (client.uid === 'u1') throw deletedIdentity(reason);
          return 'GUEST';
        },
        destroyUserData: jest.fn(async (uid: string) => void ctx.calls.push(`destroy:${uid}`)),
      });
      ctx.fake.uid = 'u1';

      await ctx.lifecycle.start();

      expect(ctx.calls).toEqual([
        'createClient:none',
        'createClient:u1',
        'startSession:u1',
        'createClient:none',
        'signOut',
        'destroy:u1',
        'signInAnonymously',
        'createClient:guest-1',
        'startSession:guest-1',
      ]);
      expect(ctx.lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
      expect(ctx.deps.log.warn).toHaveBeenCalledWith('Signed-in identity was deleted; starting a fresh guest', {
        reason,
      });
    },
  );

  it('ends in the error screen, not a loop, when it is refused again in the same start', async () => {
    // Signing out fails, so Firebase still holds the deleted identity on the second pass.
    const { lifecycle, fake, calls } = refusing('u1', { signOut: jest.fn().mockRejectedValue(new Error('storage')) });
    fake.uid = 'u1';

    await lifecycle.start();

    expect(calls.filter((call) => call === 'startSession:u1')).toHaveLength(2);
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'error', failure: 'service_unavailable' });
  });

  it('switching into a deleted account throws IdentityDeletedError and leaves a fresh guest', async () => {
    const { lifecycle, fake, calls } = refusing('u9');
    await lifecycle.start();
    fake.anonymousUid = 'guest-2';
    calls.length = 0;

    await expect(
      lifecycle.switchAccount(async () => {
        fake.uid = 'u9';
      }),
    ).rejects.toBeInstanceOf(IdentityDeletedError);

    expect(calls).toContain('destroy:u9');
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-2' });
  });

  it('a later switch that works throws nothing', async () => {
    const { lifecycle, fake } = refusing('u9');
    await lifecycle.start();
    await expect(lifecycle.switchAccount(async () => void (fake.uid = 'u9'))).rejects.toBeInstanceOf(
      IdentityDeletedError,
    );

    fake.role = 'CUSTOMER';
    await expect(lifecycle.switchAccount(async () => void (fake.uid = 'u3'))).resolves.toBeUndefined();
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'u3' });
  });
});

/** Lets the promises the lifecycle did not wait for run until `call` was made. */
async function waitForCall(calls: string[], call: string): Promise<void> {
  for (let i = 0; i < 20 && !calls.includes(call); i += 1) await Promise.resolve();
  expect(calls).toContain(call);
}

async function waitForState(lifecycle: { getSnapshot(): { state: { status: string } } }, status: string) {
  for (let i = 0; i < 20 && lifecycle.getSnapshot().state.status !== status; i += 1) await Promise.resolve();
  expect(lifecycle.getSnapshot().state.status).toBe(status);
}
