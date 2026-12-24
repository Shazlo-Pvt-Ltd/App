import { AppError } from '../../infrastructure/graphql/errors';
import { createAccountActions } from '../accountActions';
import type { Role } from '../domain/session';
import { createSessionLifecycle } from '../sessionLifecycle';
import { createSignUpActions, type SignUpDeps } from '../signUpActions';

const firebaseError = (code: string) => Object.assign(new Error(code), { code });
const coreError = (code: string) => new AppError({ kind: 'core', code, message: code });
/** What React Native Firebase really sends on the phone for these two cases: a generic code, with the reason only in the message. */
const nativeError = (message: string) =>
  Object.assign(new Error(`[auth/unknown] ${message}`), { code: 'auth/unknown' });
const ALREADY_LINKED = 'User has already been linked to the given provider.';
const ALREADY_IN_USE = 'This credential is already associated with a different user account.';
const EMAIL_IN_USE = 'The email address is already in use by another account.';

const EMAIL = {
  firstName: ' Riya ',
  age: 21,
  gender: 'WOMEN' as const,
  email: ' riya@example.com ',
  password: 'shazlo-demo-1',
  acceptedTerms: true,
};
const DETAILS = { firstName: ' Riya ', age: 30, gender: 'MEN' as const, acceptedTerms: true };

/** What Core publishes in publicConfig today (shazlo-server config/settings/accounts.py). */
const VERSIONS = { termsVersion: '2026-11-21', privacyVersion: '2026-11-21' };
/** Core counts the youngest age a year of birth allows, so an age is sent as current year − age − 1. */
const bornFor = (age: number) => new Date().getFullYear() - age - 1;
const completed = (firstName: string, age: number, gender: string, versions = VERSIONS) =>
  `completeSignUp(${firstName},${versions.termsVersion},${versions.privacyVersion},${bornFor(age)},${gender})`;

/** The real lifecycle over a fake Firebase and Core, started as the guest `guest-1`. */
type Fake = { uid: string | null; role: Role };

async function setup(overrides: Partial<SignUpDeps> | ((calls: string[], fake: Fake) => Partial<SignUpDeps>) = {}) {
  const calls: string[] = [];
  const fake: Fake = { uid: null, role: 'GUEST' };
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
  const log = { warn: jest.fn() };
  const deps: SignUpDeps = {
    getGoogleAccount: record('getGoogleAccount', {
      idToken: 'google-token',
      givenName: 'Riya',
    }) as SignUpDeps['getGoogleAccount'],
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
    consentVersions: record('consentVersions', VERSIONS) as SignUpDeps['consentVersions'],
    completeSignUp: async (input) => {
      const { firstName, termsVersion, privacyVersion, birthYear, gender } = input;
      calls.push(`completeSignUp(${firstName},${termsVersion},${privacyVersion},${birthYear},${gender})`);
    },
    log,
    ...(typeof overrides === 'function' ? overrides(calls, fake) : overrides),
  };
  const actions = createSignUpActions(lifecycle, deps);
  const status = () => lifecycle.getSnapshot().state.status;
  return { actions, lifecycle, calls, status, log, fake };
}

/** The same, with Sign in beside it: `signInAs` signs in as Firebase's uid, or with a wrong password (null). */
async function setupWithSignIn(overrides?: Parameters<typeof setup>[0]) {
  const context = await setup(overrides);
  const { fake, lifecycle } = context;
  const signInAs = (uid: string | null, role: Role = 'GUEST') =>
    createAccountActions(lifecycle, {
      signInWithEmail: async () => {
        if (uid === null) throw firebaseError('auth/invalid-credential');
        fake.role = role;
        return (fake.uid = uid);
      },
      sendPasswordResetEmail: async () => undefined,
    }).signInWithEmail('someone@example.com', 'secret-1');
  return { ...context, signInAs };
}

describe('signing up with email', () => {
  it('reads the consent versions as the person accepts, links the email to the guest, sends the verification email and waits', async () => {
    const { actions, calls, status } = await setup();
    expect(await actions.startEmailSignUp(EMAIL)).toEqual({ outcome: 'verification_sent' });
    expect(calls).toEqual([
      'consentVersions',
      'linkEmailPassword(riya@example.com,shazlo-demo-1)',
      'sendVerificationEmail',
    ]);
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
      'consentVersions',
      'linkEmailPassword(riya@example.com,shazlo-demo-1)',
      'unlinkPassword',
      'linkEmailPassword(riya@example.com,shazlo-demo-1)',
      'sendVerificationEmail',
    ]);
  });

  it('replaces an earlier link when the phone reports "already linked" with the generic code', async () => {
    let first = true;
    const { actions, calls } = await setup((calls) => ({
      linkEmailPassword: async (email, password) => {
        calls.push(`linkEmailPassword(${email},${password})`);
        if (first) {
          first = false;
          throw nativeError(ALREADY_LINKED);
        }
      },
    }));
    expect(await actions.startEmailSignUp(EMAIL)).toEqual({ outcome: 'verification_sent' });
    expect(calls).toContain('unlinkPassword');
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

describe('the age and the gender', () => {
  it('refuses an age under 13 before the email is linked, and stays a guest', async () => {
    const { actions, calls, status } = await setup();
    expect(await actions.startEmailSignUp({ ...EMAIL, age: 12 })).toEqual({ outcome: 'failed', failure: 'too_young' });
    // Core would refuse it only after the person verified the email; nothing is linked or sent.
    expect(calls).toEqual([]);
    expect(status()).toBe('guest');
    expect(actions.pendingEmail()).toBeNull();
  });

  it.each([0, -3, 121, 21.5, Number.NaN])('refuses %p as an age before the email is linked', async (age) => {
    const { actions, calls, status } = await setup();
    expect(await actions.startEmailSignUp({ ...EMAIL, age })).toEqual({ outcome: 'failed', failure: 'invalid_age' });
    expect(calls).toEqual([]);
    expect(status()).toBe('guest');
  });

  it.each([13, 120])('takes %p and sends the year of birth Core counts from', async (age) => {
    const { actions, calls } = await setup();
    expect(await actions.startEmailSignUp({ ...EMAIL, age })).toEqual({ outcome: 'verification_sent' });
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'completed' });
    // 13 now: born current year − 14 at the earliest, which Core counts as 13 (current − birth − 1).
    expect(calls).toContain(completed('Riya', age, 'WOMEN'));
  });

  it.each([
    ['MEN' as const, 'MEN'],
    ['OTHER' as const, 'OTHER'],
    [null, 'UNSPECIFIED'],
  ])('sends the gender %p as %s', async (gender, sent) => {
    const { actions, calls } = await setup();
    await actions.startEmailSignUp({ ...EMAIL, gender });
    await actions.checkEmailVerified();
    expect(calls).toContain(completed('Riya', 21, sent));
  });

  it('keeps the age and gender of the newest try when the person tries again', async () => {
    const { actions, calls } = await setup();
    await actions.startEmailSignUp(EMAIL);
    await actions.startEmailSignUp({ ...EMAIL, age: 34, gender: null });
    await actions.checkEmailVerified();
    expect(calls).toContain(completed('Riya', 34, 'UNSPECIFIED'));
  });
});

describe('the consent versions', () => {
  /** Core's publicConfig over time: a test moves it on to publish new terms. */
  function publishing(initial = VERSIONS) {
    const config = { published: initial };
    const overrides = (calls: string[]): Partial<SignUpDeps> => ({
      consentVersions: async () => {
        calls.push('consentVersions');
        return config.published;
      },
      // Core takes only the versions it publishes now (_check_consent).
      completeSignUp: async (input) => {
        calls.push(`completeSignUp(${input.termsVersion},${input.privacyVersion})`);
        if (
          input.termsVersion !== config.published.termsVersion ||
          input.privacyVersion !== config.published.privacyVersion
        ) {
          throw coreError('consent_outdated');
        }
      },
    });
    return { config, overrides };
  }
  const NEWER = { termsVersion: '2027-02-01', privacyVersion: '2026-11-21' };
  const sent = (versions: typeof VERSIONS) => `completeSignUp(${versions.termsVersion},${versions.privacyVersion})`;

  it('sends the versions publicConfig gives, never a fixed one', async () => {
    const published = { termsVersion: '2027-02-01', privacyVersion: '2027-01-15' };
    const { actions, calls } = await setup({ consentVersions: async () => published });
    await actions.startEmailSignUp(EMAIL);
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'completed' });
    expect(calls).toContain(completed('Riya', 21, 'WOMEN', published));
  });

  it('sends the versions read when the person accepted, not newer ones published while they verify', async () => {
    const { config, overrides } = publishing();
    const { actions, calls } = await setup(overrides);
    await actions.startEmailSignUp(EMAIL);
    config.published = NEWER; // the terms change before the person taps "I have verified my email"
    calls.length = 0;
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'failed', failure: 'consent_outdated' });
    // The person accepted VERSIONS; Core refuses them, and the newer ones are not sent on their behalf.
    expect(calls).toEqual([
      'reloadEmailVerified',
      'reauthenticateWithPassword(riya@example.com,shazlo-demo-1)',
      'refreshIdToken',
      sent(VERSIONS),
    ]);
  });

  it('does not send again when Core says the terms changed: says so, and waits for the person to accept them', async () => {
    const { config, overrides } = publishing();
    const { actions, calls, status } = await setup(overrides);
    await actions.startEmailSignUp(EMAIL);
    config.published = NEWER;
    expect(actions.mustAcceptTermsAgain()).toBe(false);
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'failed', failure: 'consent_outdated' });
    expect(calls.filter((call) => call.startsWith('completeSignUp'))).toHaveLength(1);
    // Read once, when the form was submitted; never again on the person's behalf.
    expect(calls.filter((call) => call === 'consentVersions')).toHaveLength(1);
    expect(actions.mustAcceptTermsAgain()).toBe(true);
    expect(status()).toBe('upgrading');
    expect(actions.pendingEmail()).toBe('riya@example.com');
  });

  it('without the terms accepted again, reads nothing and sends nothing', async () => {
    const { config, overrides } = publishing();
    const { actions, calls, status } = await setup(overrides);
    await actions.startEmailSignUp(EMAIL);
    config.published = NEWER;
    await actions.checkEmailVerified();
    calls.length = 0;
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'failed', failure: 'consent_outdated' });
    expect(await actions.checkEmailVerified({ acceptedTerms: false })).toEqual({
      outcome: 'failed',
      failure: 'consent_outdated',
    });
    expect(calls).toEqual([]);
    expect(actions.mustAcceptTermsAgain()).toBe(true);
    expect(status()).toBe('upgrading');
  });

  it('reads the versions again when the person accepts the new terms, and sends those', async () => {
    const { config, overrides } = publishing();
    const { actions, calls, status } = await setup(overrides);
    await actions.startEmailSignUp(EMAIL);
    config.published = NEWER;
    await actions.checkEmailVerified();
    calls.length = 0;
    expect(await actions.checkEmailVerified({ acceptedTerms: true })).toEqual({ outcome: 'completed' });
    expect(calls).toEqual([
      'consentVersions',
      'reloadEmailVerified',
      'reauthenticateWithPassword(riya@example.com,shazlo-demo-1)',
      'refreshIdToken',
      sent(NEWER),
    ]);
    expect(actions.mustAcceptTermsAgain()).toBe(false);
    expect(status()).toBe('customer');
  });

  it('asks once more when the terms change again after the person accepted them again', async () => {
    const { config, overrides } = publishing();
    const NEWEST = { termsVersion: '2027-03-01', privacyVersion: '2027-03-01' };
    let publishOnRefresh: typeof VERSIONS | null = null;
    const { actions, calls } = await setup((calls) => ({
      ...overrides(calls),
      refreshIdToken: async () => {
        calls.push('refreshIdToken');
        if (publishOnRefresh) config.published = publishOnRefresh;
      },
    }));
    await actions.startEmailSignUp(EMAIL);
    config.published = NEWER;
    await actions.checkEmailVerified();
    // The person accepts NEWER; Core publishes NEWEST between that read and the send.
    publishOnRefresh = NEWEST;
    calls.length = 0;
    expect(await actions.checkEmailVerified({ acceptedTerms: true })).toEqual({
      outcome: 'failed',
      failure: 'consent_outdated',
    });
    expect(calls.filter((call) => call.startsWith('completeSignUp'))).toEqual([sent(NEWER)]);
    expect(calls.filter((call) => call === 'consentVersions')).toHaveLength(1);
    expect(actions.mustAcceptTermsAgain()).toBe(true);
  });

  it('keeps asking when the versions cannot be read as the person accepts again, and sends nothing', async () => {
    const { config, overrides } = publishing();
    let offline = false;
    const { actions, calls } = await setup((calls) => ({
      ...overrides(calls),
      consentVersions: async () => {
        calls.push('consentVersions');
        if (offline) throw new AppError({ kind: 'network', code: 'network', message: 'Network request failed' });
        return config.published;
      },
    }));
    await actions.startEmailSignUp(EMAIL);
    config.published = NEWER;
    await actions.checkEmailVerified();
    offline = true;
    calls.length = 0;
    expect(await actions.checkEmailVerified({ acceptedTerms: true })).toEqual({
      outcome: 'failed',
      failure: 'offline',
    });
    expect(calls).toEqual(['consentVersions']);
    expect(actions.mustAcceptTermsAgain()).toBe(true);
  });

  it('does not try again for any other refusal', async () => {
    const { actions, calls } = await setup((calls) => ({
      completeSignUp: async () => {
        calls.push('completeSignUp');
        throw coreError('age_below_minimum');
      },
    }));
    await actions.startEmailSignUp(EMAIL);
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'failed', failure: 'too_young' });
    expect(calls.filter((call) => call === 'completeSignUp')).toHaveLength(1);
    expect(actions.mustAcceptTermsAgain()).toBe(false);
  });

  it('reports a failure to read the versions on the form, before the email is linked', async () => {
    const { actions, calls, status, log } = await setup({
      consentVersions: async () => {
        throw new AppError({ kind: 'network', code: 'network', message: 'Network request failed' });
      },
    });
    expect(await actions.startEmailSignUp(EMAIL)).toEqual({ outcome: 'failed', failure: 'offline' });
    expect(calls).toEqual([]);
    expect(status()).toBe('guest');
    expect(actions.pendingEmail()).toBeNull();
    expect(log.warn).toHaveBeenCalledWith(
      'Sign-up step failed',
      expect.objectContaining({ step: 'consent_versions', code: 'network' }),
    );
  });

  it('on the Google details step, reads the versions as the person submits, before signing in again', async () => {
    const { actions, calls } = await setup();
    await actions.continueWithGoogle();
    calls.length = 0;
    await actions.finishGoogleSignUp(DETAILS);
    expect(calls.slice(0, 2)).toEqual(['consentVersions', 'reauthenticateWithGoogle(google-token)']);
  });

  it('on the Google details step, says the terms changed and sends nothing more; the next submit is a new acceptance', async () => {
    const { config, overrides } = publishing();
    const { actions, calls, status } = await setup((calls) => {
      const base = overrides(calls);
      return {
        ...base,
        // The terms change between reading them and sending them.
        refreshIdToken: async () => {
          calls.push('refreshIdToken');
          config.published = NEWER;
        },
      };
    });
    await actions.continueWithGoogle();
    calls.length = 0;
    expect(await actions.finishGoogleSignUp(DETAILS)).toEqual({ outcome: 'failed', failure: 'consent_outdated' });
    expect(calls.filter((call) => call.startsWith('completeSignUp'))).toEqual([sent(VERSIONS)]);
    expect(calls.filter((call) => call === 'consentVersions')).toHaveLength(1);
    expect(status()).toBe('upgrading');
    expect(actions.pendingGoogleFirstName()).toBe('Riya');

    // The person ticks the box again and submits: the versions are read at that moment.
    calls.length = 0;
    expect(await actions.finishGoogleSignUp(DETAILS)).toEqual({ outcome: 'completed' });
    expect(calls).toEqual(['consentVersions', 'reauthenticateWithGoogle(google-token)', 'refreshIdToken', sent(NEWER)]);
  });

  it('on the Google details step, reports a failure to read the versions before signing in again', async () => {
    const { actions, calls, status } = await setup({
      consentVersions: async () => {
        throw new AppError({ kind: 'network', code: 'network', message: 'Network request failed' });
      },
    });
    await actions.continueWithGoogle();
    calls.length = 0;
    expect(await actions.finishGoogleSignUp(DETAILS)).toEqual({ outcome: 'failed', failure: 'offline' });
    expect(calls).toEqual([]);
    expect(status()).toBe('upgrading');
    expect(actions.pendingGoogleFirstName()).toBe('Riya');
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

    // Core needs a sign-in from the last few minutes, and a token that shows the verified email. The
    // versions are the ones read when the person accepted the terms on the form, not read again here.
    expect(calls).toEqual([
      'reloadEmailVerified',
      'reauthenticateWithPassword(riya@example.com,shazlo-demo-1)',
      'refreshIdToken',
      completed('Riya', 21, 'WOMEN'),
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

describe('continuing with Google', () => {
  it('links a new Google account to the guest, then asks for the details: first name, age, gender and terms', async () => {
    const { actions, calls, status } = await setup();

    expect(await actions.continueWithGoogle()).toEqual({ outcome: 'needs_details', firstName: 'Riya' });
    // Linked to the guest's own Firebase user, so the guest's swipes carry over. Nothing sent to Core yet.
    expect(calls).toEqual(['getGoogleAccount', 'linkGoogle(google-token)']);
    expect(status()).toBe('upgrading');
    expect(actions.pendingGoogleFirstName()).toBe('Riya');

    calls.length = 0;
    expect(await actions.finishGoogleSignUp(DETAILS)).toEqual({ outcome: 'completed' });
    expect(calls).toEqual([
      'consentVersions',
      'reauthenticateWithGoogle(google-token)',
      'refreshIdToken',
      completed('Riya', 30, 'MEN'),
    ]);
    expect(status()).toBe('customer');
    expect(actions.pendingGoogleFirstName()).toBeNull();
  });

  it('suggests an empty first name when Google gives none', async () => {
    const { actions } = await setup({ getGoogleAccount: async () => ({ idToken: 'google-token', givenName: null }) });
    expect(await actions.continueWithGoogle()).toEqual({ outcome: 'needs_details', firstName: '' });
  });

  it('does nothing when the person closes the picker', async () => {
    const { actions, calls, status } = await setup({ getGoogleAccount: async () => null });
    expect(await actions.continueWithGoogle()).toEqual({ outcome: 'cancelled' });
    expect(calls).toEqual([]);
    expect(status()).toBe('guest');
  });

  it.each([
    ['credential-already-in-use', () => firebaseError('auth/credential-already-in-use')],
    ['the generic code, credential message', () => nativeError(ALREADY_IN_USE)],
    ['email-already-in-use', () => firebaseError('auth/email-already-in-use')],
    ['the generic code, email message', () => nativeError(EMAIL_IN_USE)],
  ])('signs straight in when the Google account is already a Shazlo customer (%s)', async (_name, error) => {
    const { actions, calls, status } = await setup({
      linkGoogle: async () => {
        throw error();
      },
    });
    expect(await actions.continueWithGoogle()).toEqual({ outcome: 'signed_in' });
    expect(calls).toContain('signInWithGoogleIdToken(google-token)');
    expect(calls.some((call) => call.startsWith('completeSignUp'))).toBe(false);
    expect(status()).toBe('customer');
    expect(actions.pendingGoogleFirstName()).toBeNull();
  });

  it('asks for the details when the Google account signed in before but never finished sign-up', async () => {
    const { actions, status } = await setup((calls, fake) => ({
      linkGoogle: async () => {
        throw nativeError(ALREADY_IN_USE);
      },
      signInWithGoogleIdToken: async () => {
        fake.uid = 'u9';
        fake.role = 'GUEST';
        return 'u9';
      },
    }));
    expect(await actions.continueWithGoogle()).toEqual({ outcome: 'needs_details', firstName: 'Riya' });
    expect(await actions.finishGoogleSignUp(DETAILS)).toEqual({ outcome: 'completed' });
    expect(status()).toBe('customer');
  });

  // "Already linked" only says that SOME Google account is linked to this Firebase user. Re-authenticating
  // with a different one fails with auth/user-mismatch (seen on a device), so the chosen account is
  // signed in to first.
  it.each([
    ['the provider-already-linked code', () => firebaseError('auth/provider-already-linked')],
    ['the generic code with the message', () => nativeError(ALREADY_LINKED)],
  ])('carries on when the same Google account was linked by an earlier try (%s)', async (_name, error) => {
    const { actions, status } = await setup((calls, fake) => ({
      linkGoogle: async () => {
        throw error();
      },
      // Same account: signing in with it keeps the same Firebase user, still a guest in Core.
      signInWithGoogleIdToken: async () => fake.uid,
    }));
    expect(await actions.continueWithGoogle()).toEqual({ outcome: 'needs_details', firstName: 'Riya' });
    expect(await actions.finishGoogleSignUp(DETAILS)).toEqual({ outcome: 'completed' });
    expect(status()).toBe('customer');
  });

  it.each([
    ['CUSTOMER' as const, { outcome: 'signed_in' }],
    ['GUEST' as const, { outcome: 'needs_details', firstName: 'Riya' }],
  ])(
    'signs in to the chosen account when a different Google account is already linked (Core role %s)',
    async (role, expected) => {
      let signedInWithChosenAccount = false;
      const { actions } = await setup((calls, fake) => ({
        linkGoogle: async () => {
          throw nativeError(ALREADY_LINKED);
        },
        // Firebase refuses to re-authenticate the current user with another person's Google account.
        reauthenticateWithGoogle: async () => {
          if (!signedInWithChosenAccount) throw firebaseError('auth/user-mismatch');
        },
        signInWithGoogleIdToken: async () => {
          signedInWithChosenAccount = true;
          fake.uid = 'u9';
          fake.role = role;
          return 'u9';
        },
      }));
      expect(await actions.continueWithGoogle()).toEqual(expected);
      if (role === 'GUEST') expect(await actions.finishGoogleSignUp(DETAILS)).toEqual({ outcome: 'completed' });
    },
  );

  it('goes back to guest when linking fails for another reason', async () => {
    const { actions, status } = await setup({
      linkGoogle: async () => {
        throw firebaseError('auth/network-request-failed');
      },
    });
    expect(await actions.continueWithGoogle()).toEqual({ outcome: 'failed', failure: 'offline' });
    expect(status()).toBe('guest');
    expect(actions.pendingGoogleFirstName()).toBeNull();
  });
});

describe('finishing a Google sign-up', () => {
  async function waitingForDetails(overrides: Partial<SignUpDeps> = {}) {
    const context = await setup(overrides);
    await context.actions.continueWithGoogle();
    context.calls.length = 0;
    return context;
  }

  it('refuses without the terms accepted, and sends nothing', async () => {
    const { actions, calls, status } = await waitingForDetails();
    expect(await actions.finishGoogleSignUp({ ...DETAILS, acceptedTerms: false })).toEqual({
      outcome: 'failed',
      failure: 'consent_required',
    });
    expect(calls).toEqual([]);
    expect(status()).toBe('upgrading');
  });

  it('refuses an age under 13 before signing in again, and keeps the details step open', async () => {
    const { actions, calls, status } = await waitingForDetails();
    expect(await actions.finishGoogleSignUp({ ...DETAILS, age: 12 })).toEqual({
      outcome: 'failed',
      failure: 'too_young',
    });
    expect(calls).toEqual([]);
    expect(status()).toBe('upgrading');
    expect(actions.pendingGoogleFirstName()).toBe('Riya');
  });

  it('refuses an age that is not a whole number of years', async () => {
    const { actions, calls } = await waitingForDetails();
    expect(await actions.finishGoogleSignUp({ ...DETAILS, age: Number.NaN })).toEqual({
      outcome: 'failed',
      failure: 'invalid_age',
    });
    expect(calls).toEqual([]);
  });

  it('sends UNSPECIFIED when no gender was picked', async () => {
    const { actions, calls } = await waitingForDetails();
    expect(await actions.finishGoogleSignUp({ ...DETAILS, gender: null })).toEqual({ outcome: 'completed' });
    expect(calls).toContain(completed('Riya', 30, 'UNSPECIFIED'));
  });

  it('keeps the details step open when Core refuses, so the person can try again or go back', async () => {
    const { actions, status } = await waitingForDetails({
      completeSignUp: async () => {
        throw coreError('email_taken');
      },
    });
    expect(await actions.finishGoogleSignUp(DETAILS)).toEqual({ outcome: 'failed', failure: 'account_exists' });
    expect(status()).toBe('upgrading');
    expect(actions.pendingGoogleFirstName()).toBe('Riya');
  });

  it('cannot finish when no Google sign-up is waiting, and says so in the log', async () => {
    const { actions, log } = await setup();
    expect(await actions.finishGoogleSignUp(DETAILS)).toEqual({ outcome: 'failed', failure: 'unknown' });
    expect(log.warn).toHaveBeenCalledWith(
      'Sign-up step failed',
      expect.objectContaining({ step: 'finish_google_sign_up', code: 'wrong_state' }),
    );
  });

  it('going back drops the waiting sign-up and leaves a plain guest', async () => {
    const { actions, status } = await waitingForDetails();
    actions.abandonGoogleSignUp();
    expect(actions.pendingGoogleFirstName()).toBeNull();
    expect(status()).toBe('guest');
  });

  it('leaving while the account is being created still follows the answer: the customer Core made', async () => {
    let answer: () => void = () => undefined;
    const { actions, status } = await waitingForDetails({
      completeSignUp: () => new Promise<void>((resolve) => (answer = resolve)),
    });
    const finishing = actions.finishGoogleSignUp(DETAILS);
    await new Promise((resolve) => setImmediate(resolve));
    actions.abandonGoogleSignUp();
    expect(status()).toBe('upgrading');
    answer();
    expect(await finishing).toEqual({ outcome: 'completed' });
    expect(status()).toBe('customer');
  });

  it('leaving while the account is being created drops a sign-up that then fails', async () => {
    let refuse: (error: Error) => void = () => undefined;
    const { actions, status } = await waitingForDetails({
      completeSignUp: () => new Promise<void>((_resolve, reject) => (refuse = reject)),
    });
    const finishing = actions.finishGoogleSignUp(DETAILS);
    await new Promise((resolve) => setImmediate(resolve));
    actions.abandonGoogleSignUp();
    refuse(new Error('Network request failed'));
    expect(await finishing).toMatchObject({ outcome: 'failed' });
    expect(status()).toBe('guest');
    expect(actions.pendingGoogleFirstName()).toBeNull();
  });

  it('going back after finishing changes nothing', async () => {
    const { actions, status } = await waitingForDetails();
    await actions.finishGoogleSignUp(DETAILS);
    actions.abandonGoogleSignUp();
    expect(status()).toBe('customer');
  });
});

describe('leaving the verify step of an email sign-up', () => {
  it('goes back to the same guest, asks nothing of Firebase, and forgets the password', async () => {
    const { actions, lifecycle, calls } = await setup();
    await actions.startEmailSignUp(EMAIL);
    calls.length = 0;
    actions.abandonEmailSignUp();
    // The email stays linked to guest-1, as after an app restart.
    expect(calls).toEqual([]);
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
    expect(actions.pendingEmail()).toBeNull();
    // Nothing is left that could complete a sign-up for whoever signs in next.
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'failed', failure: 'unknown' });
    expect(calls).toEqual([]);
  });

  it('then signs in to another account, which gets nothing of the sign-up', async () => {
    const { actions, lifecycle, calls, signInAs } = await setupWithSignIn();
    await actions.startEmailSignUp(EMAIL);
    actions.abandonEmailSignUp();
    calls.length = 0;
    expect(await signInAs('u9', 'CUSTOMER')).toEqual({ outcome: 'signed_in' });
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'u9' });
    expect(calls).toEqual([]);
  });

  it('a wrong password then leaves the same guest, who can sign up again with the same email', async () => {
    let linked = false;
    const { actions, lifecycle, calls, signInAs } = await setupWithSignIn((calls) => ({
      linkEmailPassword: async (email) => {
        calls.push(`linkEmailPassword(${email})`);
        if (linked) throw firebaseError('auth/provider-already-linked');
        linked = true;
      },
      unlinkPassword: async () => {
        calls.push('unlinkPassword');
        linked = false;
      },
    }));
    await actions.startEmailSignUp(EMAIL);
    actions.abandonEmailSignUp();
    expect(await signInAs(null)).toEqual({ outcome: 'failed', failure: 'wrong_credentials' });
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });

    calls.length = 0;
    expect(await actions.startEmailSignUp(EMAIL)).toEqual({ outcome: 'verification_sent' });
    expect(calls).toEqual([
      'consentVersions',
      'linkEmailPassword(riya@example.com)',
      'unlinkPassword',
      'linkEmailPassword(riya@example.com)',
      'sendVerificationEmail',
    ]);
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'completed' });
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'guest-1' });
  });

  it('signing in with the email just linked says there is no account yet, and keeps the guest', async () => {
    const { actions, lifecycle, signInAs } = await setupWithSignIn();
    await actions.startEmailSignUp(EMAIL);
    actions.abandonEmailSignUp();
    // Firebase holds that email on guest-1 itself, and Core still sees a guest.
    expect(await signInAs('guest-1', 'GUEST')).toEqual({ outcome: 'no_account' });
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-1' });
  });

  it('while the account is being created, follows the answer: the customer Core made', async () => {
    let answer: () => void = () => undefined;
    const { actions, status } = await setup({
      completeSignUp: () => new Promise<void>((resolve) => (answer = resolve)),
    });
    await actions.startEmailSignUp(EMAIL);
    const checking = actions.checkEmailVerified();
    await new Promise((resolve) => setImmediate(resolve));
    actions.abandonEmailSignUp();
    // Still upgrading, so nobody can sign in over a sign-up that may be going through.
    expect(status()).toBe('upgrading');
    answer();
    expect(await checking).toEqual({ outcome: 'completed' });
    expect(status()).toBe('customer');
  });

  it('while the check is on its way, drops the sign-up once it did not go through', async () => {
    let verified: (value: boolean) => void = () => undefined;
    const { actions, status } = await setup({
      reloadEmailVerified: () => new Promise<boolean>((resolve) => (verified = resolve)),
    });
    await actions.startEmailSignUp(EMAIL);
    const checking = actions.checkEmailVerified();
    actions.abandonEmailSignUp();
    expect(status()).toBe('upgrading');
    verified(false);
    expect(await checking).toEqual({ outcome: 'not_verified' });
    expect(status()).toBe('guest');
    expect(actions.pendingEmail()).toBeNull();
  });

  it('never drops a newer sign-up begun before the old check answered', async () => {
    let verified: (value: boolean) => void = () => undefined;
    const { actions, status } = await setup({
      reloadEmailVerified: () => new Promise<boolean>((resolve) => (verified = resolve)),
    });
    await actions.startEmailSignUp(EMAIL);
    const checking = actions.checkEmailVerified();
    actions.abandonEmailSignUp();
    await actions.startEmailSignUp({ ...EMAIL, email: 'new@example.com' });
    verified(false);
    await checking;
    expect(actions.pendingEmail()).toBe('new@example.com');
    expect(status()).toBe('upgrading');
  });

  it('an old check that answers while a newer email is still being linked does not end the newer sign-up', async () => {
    let verified: (value: boolean) => void = () => undefined;
    let linked: () => void = () => undefined;
    let links = 0;
    const { actions, status } = await setup({
      reloadEmailVerified: jest
        .fn<Promise<boolean>, []>()
        .mockImplementationOnce(() => new Promise((resolve) => (verified = resolve)))
        .mockResolvedValue(true),
      linkEmailPassword: () => (++links === 1 ? Promise.resolve() : new Promise((resolve) => (linked = resolve))),
    });
    await actions.startEmailSignUp(EMAIL);
    const oldCheck = actions.checkEmailVerified();
    actions.abandonEmailSignUp();
    const newer = actions.startEmailSignUp({ ...EMAIL, email: 'new@example.com' });
    await new Promise((resolve) => setImmediate(resolve));
    verified(false);
    await oldCheck;
    expect(status()).toBe('upgrading');
    linked();
    expect(await newer).toEqual({ outcome: 'verification_sent' });
    expect(await actions.checkEmailVerified()).toEqual({ outcome: 'completed' });
    expect(status()).toBe('customer');
  });

  it('an old check that answers after Continue with Google does not end the Google sign-up', async () => {
    let verified: (value: boolean) => void = () => undefined;
    const { actions, status } = await setup({
      reloadEmailVerified: () => new Promise<boolean>((resolve) => (verified = resolve)),
    });
    await actions.startEmailSignUp(EMAIL);
    const oldCheck = actions.checkEmailVerified();
    actions.abandonEmailSignUp();
    expect(await actions.continueWithGoogle()).toEqual({ outcome: 'needs_details', firstName: 'Riya' });
    verified(false);
    await oldCheck;
    expect(status()).toBe('upgrading');
    expect(await actions.finishGoogleSignUp(DETAILS)).toEqual({ outcome: 'completed' });
    expect(status()).toBe('customer');
  });

  it('leaving during a newer check waits for it, even when an older check ended meanwhile', async () => {
    let verified: (value: boolean) => void = () => undefined;
    let created: () => void = () => undefined;
    const { actions, status } = await setup({
      reloadEmailVerified: jest
        .fn<Promise<boolean>, []>()
        .mockImplementationOnce(() => new Promise((resolve) => (verified = resolve)))
        .mockResolvedValue(true),
      completeSignUp: () => new Promise<void>((resolve) => (created = resolve)),
    });
    await actions.startEmailSignUp(EMAIL);
    const oldCheck = actions.checkEmailVerified();
    actions.abandonEmailSignUp();
    await actions.startEmailSignUp({ ...EMAIL, email: 'new@example.com' });
    const newCheck = actions.checkEmailVerified();
    await new Promise((resolve) => setImmediate(resolve));
    verified(false);
    await oldCheck;
    actions.abandonEmailSignUp();
    // Core is creating the account, so nobody may sign in over it.
    expect(status()).toBe('upgrading');
    created();
    expect(await newCheck).toEqual({ outcome: 'completed' });
    expect(status()).toBe('customer');
  });

  it('changes nothing after finishing, or when no sign-up waits', async () => {
    const { actions, status } = await setup();
    actions.abandonEmailSignUp();
    expect(status()).toBe('guest');
    await actions.startEmailSignUp(EMAIL);
    await actions.checkEmailVerified();
    actions.abandonEmailSignUp();
    expect(status()).toBe('customer');
  });
});

describe('reporting a failed step', () => {
  it('logs which step failed and its error code, without the email, password or name', async () => {
    const { actions, log } = await setup({
      linkEmailPassword: async () => {
        throw firebaseError('auth/operation-not-allowed');
      },
    });
    await actions.startEmailSignUp(EMAIL);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith('Sign-up step failed', {
      step: 'link_email',
      code: 'auth/operation-not-allowed',
      message: 'auth/operation-not-allowed',
    });
    expect(JSON.stringify(log.warn.mock.calls)).not.toMatch(/riya|shazlo-demo-1/i);
  });

  it('logs a refusal that has no error, with the session state, so no failure is silent', async () => {
    const { actions, lifecycle, log } = await setup();
    lifecycle.startUpgrade();
    lifecycle.finishUpgrade(); // now a customer: there is nobody to sign up
    await actions.continueWithGoogle();
    expect(log.warn).toHaveBeenCalledWith('Sign-up step failed', {
      step: 'continue_with_google',
      code: 'wrong_state',
      message: 'session is customer, pending sign-up: no',
    });
  });

  it('names the Core step when completing is refused', async () => {
    const { actions, log } = await setup({
      completeSignUp: async () => {
        throw coreError('sign_in_stale');
      },
    });
    await actions.continueWithGoogle();
    await actions.finishGoogleSignUp(DETAILS);
    expect(log.warn).toHaveBeenCalledWith(
      'Sign-up step failed',
      expect.objectContaining({ step: 'complete_sign_up', code: 'sign_in_stale' }),
    );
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
