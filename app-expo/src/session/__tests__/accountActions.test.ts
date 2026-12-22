import { AppError, type ErrorKind } from '../../infrastructure/graphql/errors';
import type { SessionState } from '../domain/session';
import {
  createAccountActions,
  type AccountActionsDeps,
  type AccountDeletionDeps,
  type DeleteAccountFailure,
} from '../accountActions';
import { IdentityDeletedError } from '../deleteAccountFailure';

interface FakeClient {
  id: string;
  stop(): void;
}

interface Options {
  /** The state before anything is asked. */
  state?: SessionState;
  /** The state an account switch ends in. */
  afterSwitch?: SessionState;
  overrides?: Partial<AccountActionsDeps<FakeClient>>;
  /** Replaces parts of the deletion deps; `null` leaves deletion out entirely. */
  deletion?: Partial<AccountDeletionDeps<FakeClient>> | null;
}

const EMAIL = 'riya@example.com';
const PASSWORD = '  my secret pass ';

function setup({
  state = { status: 'customer', uid: 'u1' },
  afterSwitch = { status: 'customer', uid: 'u9' },
  overrides = {},
  deletion = {},
}: Options = {}) {
  const calls: string[] = [];
  const client: FakeClient = { id: 'client-u1', stop: () => undefined };
  let current: SessionState = state;
  const listeners = new Set<() => void>();
  /** Moves the session on and tells subscribers, as the lifecycle publishes each change. */
  const set = (next: SessionState) => {
    current = next;
    listeners.forEach((listener) => listener());
  };
  const uidOf = (from: SessionState) => ('uid' in from ? from.uid : null);
  const lifecycle = {
    switchAccount: jest.fn(async (signIn: () => Promise<unknown>) => {
      calls.push('switchAccount');
      const uid = uidOf(current);
      if (uid !== null) set({ status: 'leaving', uid, reason: 'account_switch' });
      await signIn();
      set(afterSwitch);
    }),
    // As the lifecycle's leave: leaving, signed out, then a fresh guest. A late refusal for someone else does nothing.
    leave: jest.fn(async (reason: 'sign_out' | 'revoked' | 'account_deleted', fromUid?: string | null) => {
      const uid = uidOf(current);
      if (uid === null || current.status === 'leaving' || (fromUid !== undefined && fromUid !== uid)) return;
      set({ status: 'leaving', uid, reason });
      set({ status: 'unauthenticated' });
      set({ status: 'guest', uid: 'g-fresh' });
    }),
    getSnapshot: () => ({ state: current, client }),
    subscribe: jest.fn((listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    beginDeletion: jest.fn(() => {
      calls.push('begin');
      if (current.status !== 'customer') return false;
      set({ status: 'leaving', uid: current.uid, reason: 'deletion' });
      return true;
    }),
    abortDeletion: jest.fn(() => {
      calls.push('abort');
      if (current.status === 'leaving' && current.reason === 'deletion') set({ status: 'customer', uid: current.uid });
    }),
    finishDeletion: jest.fn(async () => {
      calls.push('finish');
      set({ status: 'unauthenticated' });
    }),
  };
  const deletionDeps: AccountDeletionDeps<FakeClient> = {
    signInMethods: jest.fn(() => ['password']),
    currentEmail: jest.fn(() => EMAIL),
    reauthenticateWithPassword: jest.fn(async () => void calls.push('reauth')),
    getGoogleAccount: jest.fn(async () => {
      calls.push('google');
      return { idToken: 'id-token' };
    }),
    reauthenticateWithGoogle: jest.fn(async () => void calls.push('reauth')),
    refreshIdToken: jest.fn(async () => void calls.push('refresh')),
    hasOpenOrders: jest.fn(async () => false),
    accountDelete: jest.fn(async () => void calls.push('accountDelete')),
    probeIdentity: jest.fn(async () => {
      calls.push('probe');
      return 'alive' as const;
    }),
    log: { info: jest.fn(), warn: jest.fn() },
    ...deletion,
  };
  const deps: AccountActionsDeps<FakeClient> = {
    signInWithEmail: jest.fn(async () => 'u9'),
    sendPasswordResetEmail: jest.fn(async () => undefined),
    ...(deletion === null ? {} : { deletion: deletionDeps }),
    ...overrides,
  };
  return {
    actions: createAccountActions(lifecycle, deps),
    lifecycle,
    deps,
    deletion: deletionDeps,
    calls,
    client,
    state: () => current,
  };
}

const firebaseError = (code: string) => Object.assign(new Error(code), { code });

const rejectsWith = (error: unknown) =>
  jest.fn(async (): Promise<never> => {
    throw error;
  });

const coreError = (code: string, extra: Record<string, unknown> = {}) =>
  new AppError({ kind: 'core', code, message: code, extra });

const ofKind = (kind: ErrorKind, code: string) => new AppError({ kind, code, message: code });

const answering = (answer: 'alive' | 'gone') => jest.fn(async () => answer);

describe('signing in with email', () => {
  it('trims the email and signs in through a switch', async () => {
    const { actions, deps } = setup();
    expect(await actions.signInWithEmail('  riya@example.com ', 'secret-1')).toEqual({ outcome: 'signed_in' });
    expect(deps.signInWithEmail).toHaveBeenCalledWith('riya@example.com', 'secret-1');
  });

  it('reports a wrong password as a failure the screen can word', async () => {
    const { actions } = setup({
      overrides: { signInWithEmail: rejectsWith(firebaseError('auth/invalid-credential')) },
    });
    expect(await actions.signInWithEmail('riya@example.com', 'nope')).toEqual({
      outcome: 'failed',
      failure: 'wrong_credentials',
    });
  });

  it('says the account was just deleted when Core refused it and a fresh guest started', async () => {
    const { actions, lifecycle } = setup();
    lifecycle.switchAccount.mockRejectedValueOnce(new IdentityDeletedError());
    expect(await actions.signInWithEmail('riya@example.com', 'secret-1')).toEqual({
      outcome: 'failed',
      failure: 'account_deleted',
    });
  });
});

describe('an email that never finished sign-up', () => {
  it('says there is no account yet when Core still sees a guest', async () => {
    const { actions } = setup({ afterSwitch: { status: 'guest', uid: 'g2' } });
    expect(await actions.signInWithEmail('riya@example.com', 'secret-1')).toEqual({ outcome: 'no_account' });
  });
});

describe('when the session cannot start after signing in', () => {
  it.each([
    [{ status: 'error', failure: 'offline' } as SessionState, 'offline'],
    [{ status: 'error', failure: 'service_unavailable' } as SessionState, 'unknown'],
  ])('reports %j as %s', async (afterSwitch, failure) => {
    const { actions } = setup({ afterSwitch });
    expect(await actions.signInWithEmail('riya@example.com', 'secret-1')).toEqual({ outcome: 'failed', failure });
  });
});

describe('Forgot password', () => {
  it('trims the email, asks Firebase for the reset email and says it was sent', async () => {
    const { actions, deps } = setup();
    expect(await actions.sendPasswordReset('  riya@example.com ')).toBe('sent');
    expect(deps.sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    expect(deps.sendPasswordResetEmail).toHaveBeenCalledWith('riya@example.com');
  });

  it('leaves the session alone', async () => {
    const { actions, lifecycle, deps } = setup();
    await actions.sendPasswordReset('riya@example.com');
    expect(lifecycle.switchAccount).not.toHaveBeenCalled();
    expect(lifecycle.leave).not.toHaveBeenCalled();
    expect(deps.signInWithEmail).not.toHaveBeenCalled();
  });

  it('asks nothing of Firebase without an address', async () => {
    const { actions, deps } = setup();
    expect(await actions.sendPasswordReset('   ')).toBe('invalid_email');
    expect(deps.sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it.each([
    // An address with no account reads as sent, so nobody can find out who has one.
    ['auth/user-not-found', 'sent'],
    ['auth/invalid-email', 'invalid_email'],
    ['auth/missing-email', 'invalid_email'],
    ['auth/network-request-failed', 'offline'],
    ['auth/too-many-requests', 'too_many_attempts'],
    ['auth/internal-error', 'failed'],
  ])('reads %s as %s', async (code, outcome) => {
    const { actions } = setup({ overrides: { sendPasswordResetEmail: rejectsWith(firebaseError(code)) } });
    expect(await actions.sendPasswordReset('riya@example.com')).toBe(outcome);
  });

  it('reads an error without a code as a failure', async () => {
    const { actions } = setup({ overrides: { sendPasswordResetEmail: rejectsWith(new Error('boom')) } });
    expect(await actions.sendPasswordReset('riya@example.com')).toBe('failed');
  });
});

describe('signing out', () => {
  it('runs the sign-out sequence', async () => {
    const { actions, lifecycle } = setup();
    await actions.signOut();
    expect(lifecycle.leave).toHaveBeenCalledWith('sign_out');
  });
});

describe('how the person signs in again before deleting', () => {
  it.each([
    [['google.com'], EMAIL, { kind: 'google' }],
    [['password'], EMAIL, { kind: 'password', email: EMAIL }],
    // An account with both uses Google (decision D12).
    [['password', 'google.com'], EMAIL, { kind: 'google' }],
    [[], EMAIL, null],
    [['password'], null, null],
    [['phone'], EMAIL, null],
  ])('%j with email %p: %j', (methods, email, expected) => {
    const { actions } = setup({ deletion: { signInMethods: () => methods, currentEmail: () => email } });
    expect(actions.deletionMethod()).toEqual(expected);
  });

  it('offers no deletion when the app was built without it', () => {
    const { actions } = setup({ deletion: null });
    expect(actions.deletionMethod()).toBeNull();
  });
});

describe('deleting the account', () => {
  it('with a password: signs in again with the current email and the password as typed, refreshes the token, then deletes', async () => {
    const { actions, deletion, calls, client, state } = setup();

    expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({ outcome: 'deleted' });

    expect(deletion.reauthenticateWithPassword).toHaveBeenCalledWith(EMAIL, PASSWORD);
    expect(deletion.accountDelete).toHaveBeenCalledWith(client);
    expect(calls).toEqual(['reauth', 'refresh', 'begin', 'accountDelete', 'finish']);
    expect(state()).toEqual({ status: 'unauthenticated' });
  });

  it('with Google: opens the picker, signs in again with its token, then deletes', async () => {
    const { actions, deletion, calls } = setup({ deletion: { signInMethods: () => ['google.com'] } });

    expect(await actions.deleteAccount({ kind: 'google' })).toEqual({ outcome: 'deleted' });

    expect(deletion.reauthenticateWithGoogle).toHaveBeenCalledWith('id-token');
    expect(calls).toEqual(['google', 'reauth', 'refresh', 'begin', 'accountDelete', 'finish']);
  });

  it('does nothing when the Google picker is closed', async () => {
    const { actions, deletion, lifecycle, state } = setup({ deletion: { getGoogleAccount: async () => null } });

    expect(await actions.deleteAccount({ kind: 'google' })).toEqual({ outcome: 'cancelled' });

    expect(deletion.reauthenticateWithGoogle).not.toHaveBeenCalled();
    expect(lifecycle.beginDeletion).not.toHaveBeenCalled();
    expect(deletion.accountDelete).not.toHaveBeenCalled();
    expect(state()).toEqual({ status: 'customer', uid: 'u1' });
  });

  it('is only for a customer', async () => {
    const { actions, deletion, calls } = setup({ state: { status: 'guest', uid: 'g1' } });
    expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
      outcome: 'failed',
      failure: 'not_signed_in',
    });
    expect(deletion.reauthenticateWithPassword).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('fails without asking anyone when the app was built without deletion', async () => {
    const { actions, lifecycle } = setup({ deletion: null });
    expect(await actions.deleteAccount({ kind: 'google' })).toEqual({ outcome: 'failed', failure: 'unknown' });
    expect(lifecycle.beginDeletion).not.toHaveBeenCalled();
  });

  it('fails without signing in again when the account has no email', async () => {
    const { actions, deletion } = setup({ deletion: { currentEmail: () => null } });
    expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
      outcome: 'failed',
      failure: 'unknown',
    });
    expect(deletion.reauthenticateWithPassword).not.toHaveBeenCalled();
  });

  describe('when signing in again fails', () => {
    it.each<[string, DeleteAccountFailure]>([
      ['auth/wrong-password', 'wrong_password'],
      ['auth/invalid-credential', 'wrong_password'],
      ['auth/user-mismatch', 'wrong_account'],
      ['auth/too-many-requests', 'too_many_attempts'],
      ['auth/network-request-failed', 'offline'],
      ['auth/internal-error', 'unknown'],
    ])('%s fails as %s and the person stays a customer', async (code, failure) => {
      const { actions, deletion, lifecycle, state } = setup({
        deletion: { reauthenticateWithPassword: rejectsWith(firebaseError(code)) },
      });
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure,
      });
      expect(lifecycle.beginDeletion).not.toHaveBeenCalled();
      expect(deletion.probeIdentity).not.toHaveBeenCalled();
      expect(deletion.accountDelete).not.toHaveBeenCalled();
      expect(state()).toEqual({ status: 'customer', uid: 'u1' });
    });

    it('fails the same way with Google', async () => {
      const { actions } = setup({
        deletion: { reauthenticateWithGoogle: rejectsWith(firebaseError('auth/user-mismatch')) },
      });
      expect(await actions.deleteAccount({ kind: 'google' })).toEqual({ outcome: 'failed', failure: 'wrong_account' });
    });

    it('finishes as deleted when Firebase no longer has the user and Core says it is gone', async () => {
      const { actions, calls, state } = setup({
        deletion: {
          reauthenticateWithPassword: rejectsWith(firebaseError('auth/user-not-found')),
          probeIdentity: answering('gone'),
        },
      });
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({ outcome: 'deleted' });
      // Leaving first, so a `revoked` answer to the check is a repeat and not a second sign-out.
      expect(calls).toEqual(['begin', 'finish']);
      expect(state()).toEqual({ status: 'unauthenticated' });
    });

    it('fails as unknown when Firebase no longer has the user but Core still knows it', async () => {
      const { actions, deletion, calls, state } = setup({
        deletion: {
          reauthenticateWithPassword: rejectsWith(firebaseError('auth/user-token-expired')),
          probeIdentity: answering('alive'),
        },
      });
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure: 'unknown',
      });
      expect(deletion.probeIdentity).toHaveBeenCalledTimes(1);
      expect(deletion.accountDelete).not.toHaveBeenCalled();
      expect(calls).toEqual(['begin', 'abort']);
      expect(state()).toEqual({ status: 'customer', uid: 'u1' });
    });

    it('fails as unknown when Core cannot be asked either', async () => {
      const { actions, state } = setup({
        deletion: {
          reauthenticateWithPassword: rejectsWith(firebaseError('auth/user-not-found')),
          probeIdentity: rejectsWith(ofKind('network', 'network')),
        },
      });
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure: 'unknown',
      });
      expect(state()).toEqual({ status: 'customer', uid: 'u1' });
    });
  });

  describe('refreshing the token', () => {
    it('fails as offline with no network, before anything is deleted', async () => {
      const { actions, lifecycle, deletion } = setup({
        deletion: { refreshIdToken: rejectsWith(firebaseError('auth/network-request-failed')) },
      });
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure: 'offline',
      });
      expect(lifecycle.beginDeletion).not.toHaveBeenCalled();
      expect(deletion.accountDelete).not.toHaveBeenCalled();
    });

    it('fails as unknown for anything else', async () => {
      const { actions } = setup({ deletion: { refreshIdToken: rejectsWith(new Error('boom')) } });
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure: 'unknown',
      });
    });
  });

  describe('with an order open', () => {
    it.each(['password', 'google'] as const)('deletes nothing and asks for no sign-in (%s)', async (kind) => {
      const { actions, deletion, calls, client, state } = setup({
        deletion: { hasOpenOrders: jest.fn(async () => true) },
      });
      const input = kind === 'google' ? { kind } : { kind, password: PASSWORD };
      expect(await actions.deleteAccount(input)).toEqual({ outcome: 'failed', failure: 'open_orders' });
      expect(deletion.hasOpenOrders).toHaveBeenCalledWith(client);
      expect(calls).toEqual([]);
      expect(state()).toEqual({ status: 'customer', uid: 'u1' });
      expect(await actions.deletionBlock()).toBe('open_orders');
    });

    it.each<[string, AppError, DeleteAccountFailure]>([
      ['offline', ofKind('network', 'network'), 'offline'],
      ['refused', ofKind('server', 'http_502'), 'unknown'],
    ])('deletes nothing when Core cannot say whether there is one (%s)', async (_name, error, failure) => {
      const { actions, calls } = setup({ deletion: { hasOpenOrders: rejectsWith(error) } });
      expect(await actions.deletionBlock()).toBe(failure);
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure,
      });
      expect(calls).toEqual([]);
    });

    it('stands in the way of nothing when there is none', async () => {
      expect(await setup().actions.deletionBlock()).toBeNull();
    });

    it('does not ask again after an attempt whose answer was lost: that one may have deleted the account', async () => {
      const { actions, deletion } = setup({
        deletion: {
          accountDelete: rejectsWith(ofKind('network', 'network')),
          probeIdentity: rejectsWith(ofKind('network', 'network')),
        },
      });
      await actions.deleteAccount({ kind: 'password', password: PASSWORD });
      expect(await actions.deletionBlock()).toBeNull();
      await actions.deleteAccount({ kind: 'password', password: PASSWORD });
      expect(deletion.hasOpenOrders).toHaveBeenCalledTimes(1);
    });
  });

  it('deletes nothing when the session will not begin the deletion', async () => {
    const { actions, lifecycle, deletion } = setup();
    lifecycle.beginDeletion.mockReturnValueOnce(false);
    expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
      outcome: 'failed',
      failure: 'unknown',
    });
    expect(deletion.accountDelete).not.toHaveBeenCalled();
  });

  describe('when Core refuses before changing anything', () => {
    it.each<[string, AppError, DeleteAccountFailure]>([
      ['sign_in_stale', coreError('sign_in_stale'), 'sign_in_stale'],
      ['rate_limited', coreError('rate_limited', { retry_after: 3600 }), 'rate_limited'],
      ['service_unavailable', coreError('service_unavailable'), 'unavailable'],
      ['another Core code', coreError('validation_error'), 'unknown'],
      // Refused locally: nothing was sent.
      ['a local refusal', ofKind('local', 'identity_changed'), 'unknown'],
    ])('%s: calls the deletion off and fails without asking Core again', async (_name, error, failure) => {
      const { actions, deletion, calls, state } = setup({ deletion: { accountDelete: rejectsWith(error) } });
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure,
      });
      expect(deletion.probeIdentity).not.toHaveBeenCalled();
      expect(calls).toEqual(['reauth', 'refresh', 'begin', 'abort']);
      expect(state()).toEqual({ status: 'customer', uid: 'u1' });
    });
  });

  it.each(['revoked', 'account_deleted'])('finishes as deleted when Core answers %s', async (reason) => {
    const { actions, deletion, calls } = setup({
      deletion: { accountDelete: rejectsWith(coreError('unauthenticated', { reason })) },
    });
    expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({ outcome: 'deleted' });
    expect(deletion.probeIdentity).not.toHaveBeenCalled();
    expect(calls).toEqual(['reauth', 'refresh', 'begin', 'finish']);
  });

  describe('when the answer is lost', () => {
    const lost: [string, AppError, DeleteAccountFailure][] = [
      ['a network failure', ofKind('network', 'network'), 'offline'],
      ['a server failure', ofKind('server', 'http_502'), 'unknown'],
      ["Core's masked unexpected error", ofKind('unexpected', 'unexpected'), 'unknown'],
    ];

    it.each(lost)(
      '%s: asks Core on the same client, and finishes when it says the account is gone',
      async (_name, error) => {
        const { actions, deletion, client, calls } = setup({
          deletion: { accountDelete: rejectsWith(error), probeIdentity: answering('gone') },
        });
        expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({ outcome: 'deleted' });
        expect(deletion.probeIdentity).toHaveBeenCalledWith(client);
        expect(calls).toEqual(['reauth', 'refresh', 'begin', 'finish']);
      },
    );

    it.each(lost)('%s: calls the deletion off when Core still knows the account', async (_name, error, failure) => {
      const { actions, deletion, state } = setup({
        deletion: { accountDelete: rejectsWith(error), probeIdentity: answering('alive') },
      });
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure,
      });
      // Never sent twice.
      expect(deletion.accountDelete).toHaveBeenCalledTimes(1);
      expect(state()).toEqual({ status: 'customer', uid: 'u1' });
    });

    it.each(lost)('%s: says it is unconfirmed when Core cannot be asked', async (_name, error) => {
      const { actions, state } = setup({
        deletion: { accountDelete: rejectsWith(error), probeIdentity: rejectsWith(ofKind('network', 'network')) },
      });
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure: 'unconfirmed',
      });
      expect(state()).toEqual({ status: 'customer', uid: 'u1' });
    });

    it('checks with Core first on the next attempt when signing in again then fails', async () => {
      const { actions, deletion, calls } = setup({
        deletion: { accountDelete: rejectsWith(ofKind('network', 'network')) },
      });
      jest.mocked(deletion.probeIdentity).mockRejectedValueOnce(ofKind('network', 'network'));
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure: 'unconfirmed',
      });

      // Core's sweep removed the Firebase user meanwhile; Firebase answers as for a wrong password.
      jest.mocked(deletion.reauthenticateWithPassword).mockRejectedValueOnce(firebaseError('auth/invalid-credential'));
      jest.mocked(deletion.probeIdentity).mockResolvedValueOnce('gone');
      calls.length = 0;
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({ outcome: 'deleted' });
      expect(calls).toEqual(['begin', 'finish']);
    });

    it('shows the sign-in failure when Core still knows the account on that next attempt', async () => {
      const { actions, deletion } = setup({
        deletion: { accountDelete: rejectsWith(ofKind('server', 'http_504')) },
      });
      jest.mocked(deletion.probeIdentity).mockRejectedValueOnce(ofKind('network', 'network'));
      await actions.deleteAccount({ kind: 'password', password: PASSWORD });

      jest.mocked(deletion.reauthenticateWithPassword).mockRejectedValueOnce(firebaseError('auth/wrong-password'));
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure: 'wrong_password',
      });
      expect(deletion.probeIdentity).toHaveBeenCalledTimes(2);

      // Core answered, so only right after: a third wrong password asks nothing of Core.
      jest.mocked(deletion.reauthenticateWithPassword).mockRejectedValueOnce(firebaseError('auth/wrong-password'));
      await actions.deleteAccount({ kind: 'password', password: PASSWORD });
      expect(deletion.probeIdentity).toHaveBeenCalledTimes(2);
    });

    it('keeps asking on later attempts while Core still cannot be asked', async () => {
      const { actions, deletion } = setup({
        deletion: {
          accountDelete: rejectsWith(ofKind('network', 'network')),
          probeIdentity: rejectsWith(ofKind('network', 'network')),
        },
      });
      await actions.deleteAccount({ kind: 'password', password: PASSWORD });
      jest
        .mocked(deletion.reauthenticateWithPassword)
        .mockRejectedValueOnce(firebaseError('auth/network-request-failed'));
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
        outcome: 'failed',
        failure: 'offline',
      });

      jest.mocked(deletion.reauthenticateWithPassword).mockRejectedValueOnce(firebaseError('auth/invalid-credential'));
      jest.mocked(deletion.probeIdentity).mockResolvedValueOnce('gone');
      expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({ outcome: 'deleted' });
      expect(deletion.probeIdentity).toHaveBeenCalledTimes(3);
    });

    describe('when a request then has that identity refused', () => {
      /** An attempt whose answer was lost, and Core could not be asked after it. */
      async function unconfirmed() {
        const ctx = setup({
          deletion: { accountDelete: rejectsWith(ofKind('network', 'network')) },
        });
        jest.mocked(ctx.deletion.probeIdentity).mockRejectedValueOnce(ofKind('network', 'network'));
        expect(await ctx.actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
          outcome: 'failed',
          failure: 'unconfirmed',
        });
        ctx.calls.length = 0;
        return ctx;
      }

      it.each(['revoked', 'account_deleted'] as const)(
        'says the next attempt deleted it after Core answers %s, and the session is a guest',
        async (reason) => {
          const { actions, lifecycle, deletion, calls, state } = await unconfirmed();
          // A background request (the bag count, say) is refused once the connection is back.
          await lifecycle.leave(reason, 'u1');
          expect(state()).toEqual({ status: 'guest', uid: 'g-fresh' });

          expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
            outcome: 'deleted',
          });
          expect(calls).toEqual([]);
          expect(deletion.log.info).toHaveBeenCalledWith('Account deleted', { step: 'refused_after_unconfirmed' });
        },
      );

      it('says it once: an attempt after that is a guest with nothing to delete', async () => {
        const { actions, lifecycle } = await unconfirmed();
        await lifecycle.leave('revoked', 'u1');
        await actions.deleteAccount({ kind: 'password', password: PASSWORD });
        expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
          outcome: 'failed',
          failure: 'not_signed_in',
        });
      });

      it('never takes a sign-out for a deletion', async () => {
        const { actions } = await unconfirmed();
        await actions.signOut();
        expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
          outcome: 'failed',
          failure: 'not_signed_in',
        });
      });

      it('deletes the next account for real, after a refusal and a sign-in to it', async () => {
        const { actions, lifecycle, deletion, calls, state } = await unconfirmed();
        await lifecycle.leave('revoked', 'u1');
        jest.mocked(deletion.accountDelete).mockImplementationOnce(async () => void calls.push('accountDelete'));
        expect(await actions.signInWithEmail('meera@example.com', 'secret-2')).toEqual({ outcome: 'signed_in' });
        expect(state()).toEqual({ status: 'customer', uid: 'u9' });
        calls.length = 0;

        expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({ outcome: 'deleted' });
        expect(calls).toEqual(['reauth', 'refresh', 'begin', 'accountDelete', 'finish']);
      });

      it("does not ask Core about the earlier account when the next account's password is wrong", async () => {
        const { actions, deletion } = await unconfirmed();
        await actions.signOut();
        await actions.signInWithEmail('meera@example.com', 'secret-2');
        jest.mocked(deletion.reauthenticateWithPassword).mockRejectedValueOnce(firebaseError('auth/wrong-password'));

        expect(await actions.deleteAccount({ kind: 'password', password: PASSWORD })).toEqual({
          outcome: 'failed',
          failure: 'wrong_password',
        });
        // Only the first attempt's question.
        expect(deletion.probeIdentity).toHaveBeenCalledTimes(1);
      });
    });

    it('keeps the question open across a closed Google picker', async () => {
      const { actions, deletion } = setup({
        deletion: { accountDelete: rejectsWith(ofKind('unexpected', 'unexpected')) },
      });
      jest.mocked(deletion.probeIdentity).mockRejectedValueOnce(ofKind('network', 'network'));
      await actions.deleteAccount({ kind: 'google' });
      jest.mocked(deletion.getGoogleAccount).mockResolvedValueOnce(null);
      expect(await actions.deleteAccount({ kind: 'google' })).toEqual({ outcome: 'cancelled' });

      jest.mocked(deletion.reauthenticateWithGoogle).mockRejectedValueOnce(firebaseError('auth/user-mismatch'));
      jest.mocked(deletion.probeIdentity).mockResolvedValueOnce('gone');
      expect(await actions.deleteAccount({ kind: 'google' })).toEqual({ outcome: 'deleted' });
    });
  });

  it('logs steps and codes, never the email or the password', async () => {
    const { actions, deletion } = setup({
      deletion: { reauthenticateWithPassword: rejectsWith(firebaseError('auth/wrong-password')) },
    });
    await actions.deleteAccount({ kind: 'password', password: PASSWORD });
    const worked = setup();
    await worked.actions.deleteAccount({ kind: 'password', password: PASSWORD });
    expect(jest.mocked(worked.deletion.log.info)).toHaveBeenCalledWith('Account deleted', { step: 'account_delete' });
    const logged = JSON.stringify([
      jest.mocked(deletion.log.warn).mock.calls,
      jest.mocked(deletion.log.info).mock.calls,
      jest.mocked(worked.deletion.log.info).mock.calls,
      jest.mocked(worked.deletion.log.warn).mock.calls,
    ]);
    expect(jest.mocked(deletion.log.warn)).toHaveBeenCalledWith('Account deletion failed', {
      step: 'reauth',
      failure: 'wrong_password',
      code: 'auth/wrong-password',
    });
    expect(logged).not.toContain(EMAIL);
    expect(logged).not.toContain(PASSWORD.trim());
  });
});
