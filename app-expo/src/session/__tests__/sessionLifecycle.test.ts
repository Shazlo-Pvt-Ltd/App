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
