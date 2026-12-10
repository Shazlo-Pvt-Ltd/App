import { AppError } from '../../infrastructure/graphql/errors';
import type { Role } from '../domain/session';
import { createSessionLifecycle } from '../sessionLifecycle';
import { createSignUpActions, type SignUpDeps } from '../signUpActions';

const firebaseError = (code: string) => Object.assign(new Error(code), { code });
const coreError = (code: string) => new AppError({ kind: 'core', code, message: code });

const EMAIL = { firstName: ' Riya ', email: ' riya@example.com ', password: 'shazlo-demo-1', acceptedTerms: true };
const GOOGLE = { firstName: 'Riya', acceptedTerms: true };

/** The real lifecycle over a fake Firebase and Core, started as the guest `guest-1`. */
async function setup(overrides: Partial<SignUpDeps> | ((calls: string[]) => Partial<SignUpDeps>) = {}) {
  const calls: string[] = [];
  const fake = { uid: null as string | null, role: 'GUEST' as Role };
  const lifecycle = createSessionLifecycle({
    currentUid: () => fake.uid,
    signInAnonymously: async () => (fake.uid = 'guest-1'),
    signOut: async () => void (fake.uid = null),
    createClient: () => ({ stop: () => undefined }),
    startSession: async () => fake.role,
    classifyFailure: () => 'service_unavailable',
    log: { warn: jest.fn(), error: jest.fn() },
  });
  await lifecycle.start();

  const record =
    <A extends unknown[]>(name: string, result: unknown = undefined) =>
    async (...args: A) => {
      calls.push(args.length > 0 ? `${name}(${args.join(',')})` : name);
      return result;
    };
  const deps: SignUpDeps = {
    getGoogleIdToken: record('getGoogleIdToken', 'google-token') as SignUpDeps['getGoogleIdToken'],
    signInWithGoogleIdToken: async (idToken) => {
      calls.push(`signInWithGoogleIdToken(${idToken})`);
      fake.uid = 'u9';
      fake.role = 'CUSTOMER';
      return 'u9';
    },
    linkEmailPassword: record('linkEmailPassword') as SignUpDeps['linkEmailPassword'],
    linkGoogle: record('linkGoogle') as SignUpDeps['linkGoogle'],
    unlinkPassword: record('unlinkPassword') as SignUpDeps['unlinkPassword'],
    sendVerificationEmail: record('sendVerificationEmail') as SignUpDeps['sendVerificationEmail'],
    reloadEmailVerified: record('reloadEmailVerified', true) as SignUpDeps['reloadEmailVerified'],
    reauthenticateWithPassword: record('reauthenticateWithPassword') as SignUpDeps['reauthenticateWithPassword'],
    reauthenticateWithGoogle: record('reauthenticateWithGoogle') as SignUpDeps['reauthenticateWithGoogle'],
    refreshIdToken: record('refreshIdToken') as SignUpDeps['refreshIdToken'],
    completeSignUp: async (input) => {
      calls.push(`completeSignUp(${input.firstName},${input.termsVersion},${input.privacyVersion})`);
    },
    ...(typeof overrides === 'function' ? overrides(calls) : overrides),
  };
  const actions = createSignUpActions(lifecycle, deps);
  const status = () => lifecycle.getSnapshot().state.status;
  return { actions, lifecycle, calls, status };
}

describe('signing up with email', () => {
  it('links the email to the guest, sends the verification email and waits', async () => {
    const { actions, calls, status } = await setup();
    expect(await actions.startEmailSignUp(EMAIL)).toEqual({ outcome: 'verification_sent' });
    expect(calls).toEqual(['linkEmailPassword(riya@example.com,shazlo-demo-1)', 'sendVerificationEmail']);
    expect(status()).toBe('upgrading');
    expect(actions.pendingEmail()).toBe('riya@example.com');
  });

  it('refuses without the terms accepted, and touches nothing', async () => {
    const { actions, calls, status } = await setup();
    expect(await actions.startEmailSignUp({ ...EMAIL, acceptedTerms: false })).toEqual({
      outcome: 'failed',
      failure: 'consent_required',
    });
    expect(calls).toEqual([]);
    expect(status()).toBe('guest');
  });

  it('goes back to guest when the email is taken', async () => {
    const { actions, calls, status } = await setup({
      linkEmailPassword: async () => {
        throw firebaseError('auth/email-already-in-use');
      },
    });
    expect(await actions.startEmailSignUp(EMAIL)).toEqual({ outcome: 'failed', failure: 'email_in_use' });
    expect(calls).not.toContain('sendVerificationEmail');
    expect(status()).toBe('guest');
    expect(actions.pendingEmail()).toBeNull();
  });

  it('replaces an earlier link when the person tries again, so the newest details are the ones used', async () => {
    let first = true;
    const { actions, calls } = await setup((calls) => ({
      linkEmailPassword: async (email, password) => {
        calls.push(`linkEmailPassword(${email},${password})`);
        if (first) {
          first = false;
          throw firebaseError('auth/provider-already-linked');
        }
      },
    }));
    expect(await actions.startEmailSignUp(EMAIL)).toEqual({ outcome: 'verification_sent' });
    expect(calls).toEqual([
      'linkEmailPassword(riya@example.com,shazlo-demo-1)',
      'unlinkPassword',
      'linkEmailPassword(riya@example.com,shazlo-demo-1)',
      'sendVerificationEmail',
    ]);
  });

  it('goes back to guest when the verification email cannot be sent', async () => {
    const { actions, status } = await setup({
      sendVerificationEmail: async () => {
        throw firebaseError('auth/too-many-requests');
      },
    });
    expect(await actions.startEmailSignUp(EMAIL)).toEqual({ outcome: 'failed', failure: 'too_many_attempts' });
    expect(status()).toBe('guest');
  });
});

describe('after the verification email', () => {
  it('sends it again', async () => {
    const { actions, calls } = await setup();
    await actions.startEmailSignUp(EMAIL);
    calls.length = 0;
    expect(await actions.resendVerification()).toEqual({ outcome: 'verification_sent' });
    expect(calls).toEqual(['sendVerificationEmail']);
  });

  it('waits when the email is not verified yet, and stays upgrading', async () => {
    const { actions, calls, status } = await setup({ reloadEmailVerified: async () => false });
    await actions.startEmailSignUp(EMAIL);
    calls.length = 0;
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'not_verified' });
    expect(calls).toEqual([]);
    expect(status()).toBe('upgrading');
  });

  it('signs in again, refreshes the token, then completes sign-up with the consent versions', async () => {
    const { actions, calls, status } = await setup();
    await actions.startEmailSignUp(EMAIL);
    calls.length = 0;

    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'completed' });

    // Core needs a sign-in from the last few minutes, and a token that shows the verified email.
    expect(calls).toEqual([
      'reloadEmailVerified',
      'reauthenticateWithPassword(riya@example.com,shazlo-demo-1)',
      'refreshIdToken',
      'completeSignUp(Riya,1,1)',
    ]);
    expect(status()).toBe('customer');
    expect(actions.pendingEmail()).toBeNull();
  });

  it('counts Core saying it is already signed up as done', async () => {
    const { actions, status } = await setup({
      completeSignUp: async () => {
        throw coreError('already_signed_up');
      },
    });
    await actions.startEmailSignUp(EMAIL);
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'completed' });
    expect(status()).toBe('customer');
  });

  it('keeps waiting on the verify screen when Core refuses, so the person can try again', async () => {
    const { actions, status } = await setup({
      completeSignUp: async () => {
        throw coreError('account_exists');
      },
    });
    await actions.startEmailSignUp(EMAIL);
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'failed', failure: 'account_exists' });
    expect(status()).toBe('upgrading');
    expect(actions.pendingEmail()).toBe('riya@example.com');
  });

  it('cannot check when no sign-up is waiting', async () => {
    const { actions } = await setup();
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'failed', failure: 'unknown' });
  });

  it('lets the person use a different email: unlinks it, forgets it, and is a guest again', async () => {
    const { actions, calls, status } = await setup();
    await actions.startEmailSignUp(EMAIL);
    calls.length = 0;
    await actions.changeEmail();
    expect(calls).toEqual(['unlinkPassword']);
    expect(actions.pendingEmail()).toBeNull();
    expect(status()).toBe('guest');
  });

  it('still lets the person leave when unlinking fails', async () => {
    const { actions, status } = await setup({
      unlinkPassword: async () => {
        throw new Error('offline');
      },
    });
    await actions.startEmailSignUp(EMAIL);
    await actions.changeEmail();
    expect(status()).toBe('guest');
  });
});

describe('signing up with Google', () => {
  it('links Google to the guest, signs in again, then completes sign-up', async () => {
    const { actions, calls, status } = await setup();
    expect(await actions.signUpWithGoogle(GOOGLE)).toEqual({ outcome: 'completed' });
    expect(calls).toEqual([
      'getGoogleIdToken',
      'linkGoogle(google-token)',
      'reauthenticateWithGoogle(google-token)',
      'refreshIdToken',
      'completeSignUp(Riya,1,1)',
    ]);
    expect(status()).toBe('customer');
  });

  it('does nothing when the person cancels the picker, or has not accepted the terms', async () => {
    const cancelled = await setup({ getGoogleIdToken: async () => null });
    expect(await cancelled.actions.signUpWithGoogle(GOOGLE)).toEqual({ outcome: 'cancelled' });
    expect(cancelled.status()).toBe('guest');

    const refused = await setup();
    expect(await refused.actions.signUpWithGoogle({ ...GOOGLE, acceptedTerms: false })).toEqual({
      outcome: 'failed',
      failure: 'consent_required',
    });
    expect(refused.calls).toEqual([]);
  });

  it('carries on when Google was already linked by an earlier try', async () => {
    const { actions, status } = await setup({
      linkGoogle: async () => {
        throw firebaseError('auth/provider-already-linked');
      },
    });
    expect(await actions.signUpWithGoogle(GOOGLE)).toEqual({ outcome: 'completed' });
    expect(status()).toBe('customer');
  });

  it('takes a Google account that already has a Shazlo account through the account switch', async () => {
    const { actions, calls, status } = await setup({
      linkGoogle: async () => {
        throw firebaseError('auth/credential-already-in-use');
      },
    });
    expect(await actions.signUpWithGoogle(GOOGLE)).toEqual({ outcome: 'existing_account' });
    expect(calls).toContain('signInWithGoogleIdToken(google-token)');
    expect(calls).not.toContain('completeSignUp(Riya,1,1)');
    expect(status()).toBe('customer');
  });

  it('goes back to guest when completing fails', async () => {
    const { actions, status } = await setup({
      completeSignUp: async () => {
        throw coreError('account_exists');
      },
    });
    expect(await actions.signUpWithGoogle(GOOGLE)).toEqual({ outcome: 'failed', failure: 'account_exists' });
    expect(status()).toBe('guest');
  });

  it('goes back to guest when linking fails for another reason', async () => {
    const { actions, status } = await setup({
      linkGoogle: async () => {
        throw firebaseError('auth/network-request-failed');
      },
    });
    expect(await actions.signUpWithGoogle(GOOGLE)).toEqual({ outcome: 'failed', failure: 'offline' });
    expect(status()).toBe('guest');
  });
});

describe('when nobody is a guest', () => {
  it('refuses to start a sign-up as a customer', async () => {
    const { actions, lifecycle, calls } = await setup();
    lifecycle.startUpgrade();
    lifecycle.finishUpgrade();
    expect(await actions.startEmailSignUp(EMAIL)).toEqual({ outcome: 'failed', failure: 'unknown' });
    expect(calls).toEqual([]);
  });
});
