import type { SessionState } from '../domain/session';
import { createAccountActions, type AccountActionsDeps } from '../accountActions';

function setup(
  afterSwitch: SessionState = { status: 'customer', uid: 'u9' },
  overrides: Partial<AccountActionsDeps> = {},
) {
  const calls: string[] = [];
  const lifecycle = {
    switchAccount: jest.fn(async (signIn: () => Promise<unknown>) => {
      calls.push('switchAccount');
      await signIn();
    }),
    leave: jest.fn(async () => undefined),
    getSnapshot: () => ({ state: afterSwitch, client: { stop: () => undefined } }),
  };
  const deps: AccountActionsDeps = {
    signInWithEmail: jest.fn(async () => 'u9'),
    ...overrides,
  };
  return { actions: createAccountActions(lifecycle, deps), lifecycle, deps, calls };
}

describe('signing in with email', () => {
  it('trims the email and signs in through a switch', async () => {
    const { actions, deps } = setup();
    expect(await actions.signInWithEmail('  riya@example.com ', 'secret-1')).toEqual({ outcome: 'signed_in' });
    expect(deps.signInWithEmail).toHaveBeenCalledWith('riya@example.com', 'secret-1');
  });

  it('reports a wrong password as a failure the screen can word', async () => {
    const { actions } = setup(undefined, {
      signInWithEmail: async () => {
        throw Object.assign(new Error('x'), { code: 'auth/invalid-credential' });
      },
    });
    expect(await actions.signInWithEmail('riya@example.com', 'nope')).toEqual({
      outcome: 'failed',
      failure: 'wrong_credentials',
    });
  });
});

describe('an email that never finished sign-up', () => {
  it('says there is no account yet when Core still sees a guest', async () => {
    const { actions } = setup({ status: 'guest', uid: 'g2' });
    expect(await actions.signInWithEmail('riya@example.com', 'secret-1')).toEqual({ outcome: 'no_account' });
  });
});

describe('when the session cannot start after signing in', () => {
  it.each([
    [{ status: 'error', failure: 'offline' } as SessionState, 'offline'],
    [{ status: 'error', failure: 'service_unavailable' } as SessionState, 'unknown'],
  ])('reports %j as %s', async (state, failure) => {
    const { actions } = setup(state);
    expect(await actions.signInWithEmail('riya@example.com', 'secret-1')).toEqual({ outcome: 'failed', failure });
  });
});

describe('signing out', () => {
  it('runs the sign-out sequence', async () => {
    const { actions, lifecycle } = setup();
    await actions.signOut();
    expect(lifecycle.leave).toHaveBeenCalledWith('sign_out');
  });
});
