/**
 * Sign-up: a guest becomes a customer on the same uid, so swipes and the database carry over
 * (architecture section 9).
 *
 * - Email: link the email and password to the guest, send the verification email, wait for the
 *   person to verify, sign in again, then `completeSignUp`.
 * - Google ("Continue with Google", the same on Sign in and on sign-up): link the chosen Google account
 *   to the guest. If that account already has its own Firebase user, switch to it instead. A Core
 *   customer is then simply signed in; otherwise the person adds a first name and accepts the terms,
 *   and the app signs in again and calls `completeSignUp`.
 *
 * Core wants a sign-in from the last few minutes and a token that shows the verified email, which is
 * why the sign-in is repeated and the token refreshed just before `completeSignUp`.
 */
import { toAppError } from '../infrastructure/graphql/apolloErrors';
import { CONSENT_VERSIONS } from './consent';
import type { ApiClient, SessionLifecycle } from './sessionLifecycle';
import { classifySignUpFailure, type SignUpFailure } from './signUpFailure';

type Failed = { outcome: 'failed'; failure: SignUpFailure };

export type SignUpOutcome =
  /** The verification email was sent; the person must open it. */
  { outcome: 'verification_sent' } | { outcome: 'completed' } | { outcome: 'not_verified' } | Failed;

export type GoogleOutcome =
  /** The Google account is a Shazlo customer: signed in, nothing more to do. */
  | { outcome: 'signed_in' }
  /** Signed in with Google, but no Shazlo account yet: ask for the first name and the terms. */
  | { outcome: 'needs_details'; firstName: string }
  | { outcome: 'cancelled' }
  | Failed;

export interface EmailSignUpInput {
  firstName: string;
  email: string;
  password: string;
  acceptedTerms: boolean;
}

export interface GoogleDetailsInput {
  firstName: string;
  acceptedTerms: boolean;
}

export interface GoogleAccount {
  idToken: string;
  /** The first name on the Google account, to suggest; null when Google gives none. */
  givenName: string | null;
}

export interface SignUpActions {
  startEmailSignUp(input: EmailSignUpInput): Promise<SignUpOutcome>;
  /** The email waiting to be verified, or null. */
  pendingEmail(): string | null;
  resendVerification(): Promise<SignUpOutcome>;
  /** "I have verified my email": check it, then complete sign-up. */
  checkEmailVerified(): Promise<SignUpOutcome>;
  /** "Use a different email": drop the linked email and go back to being a plain guest. */
  changeEmail(): Promise<void>;
  /** "Continue with Google", on Sign in and on sign-up alike. */
  continueWithGoogle(): Promise<GoogleOutcome>;
  /** The first name suggested for the Google sign-up waiting for its details, or null when none waits. */
  pendingGoogleFirstName(): string | null;
  finishGoogleSignUp(input: GoogleDetailsInput): Promise<SignUpOutcome>;
  /** The person left the details step: forget it and go back to being a plain guest. */
  abandonGoogleSignUp(): void;
}

export interface SignUpDeps {
  /** Opens Google's account picker. Null when the person closes it. */
  getGoogleAccount(): Promise<GoogleAccount | null>;
  signInWithGoogleIdToken(idToken: string): Promise<unknown>;
  linkEmailPassword(email: string, password: string): Promise<void>;
  linkGoogle(idToken: string): Promise<void>;
  unlinkPassword(): Promise<void>;
  sendVerificationEmail(): Promise<void>;
  /** Reloads the Firebase user and says whether its email is verified. */
  reloadEmailVerified(): Promise<boolean>;
  reauthenticateWithPassword(email: string, password: string): Promise<void>;
  reauthenticateWithGoogle(idToken: string): Promise<void>;
  /** Forces a new ID token, so Core sees the fresh sign-in and the verified email. */
  refreshIdToken(): Promise<void>;
  completeSignUp(input: { firstName: string; termsVersion: string; privacyVersion: string }): Promise<void>;
  /** Where a failed step is reported: its name and error code, never the person's details. */
  log: { warn(message: string, data?: Record<string, unknown>): void };
}

type Lifecycle = Pick<
  SessionLifecycle<ApiClient>,
  'getSnapshot' | 'startUpgrade' | 'finishUpgrade' | 'abandonUpgrade' | 'switchAccount'
>;

function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
}

/**
 * React Native Firebase reports some errors on Android with the generic code `auth/unknown` and the
 * reason only in the message (seen on a device for "already linked"). So these two are recognised by
 * their code or by their message.
 */
function isProviderAlreadyLinked(error: unknown): boolean {
  return (
    errorCode(error) === 'auth/provider-already-linked' ||
    /already been linked to the given provider/i.test(message(error))
  );
}

function isCredentialAlreadyInUse(error: unknown): boolean {
  return (
    errorCode(error) === 'auth/credential-already-in-use' ||
    /already associated with a different user account/i.test(message(error))
  );
}

/** Linking Google failed because that Google account (or its email) already belongs to another Firebase user. */
function isGoogleAccountTaken(error: unknown): boolean {
  return (
    isCredentialAlreadyInUse(error) ||
    errorCode(error) === 'auth/email-already-in-use' ||
    /email address is already in use by another account/i.test(message(error))
  );
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : '';
}

const failed = (error: unknown): Failed => ({ outcome: 'failed', failure: classifySignUpFailure(error) });
const consentRequired: Failed = { outcome: 'failed', failure: 'consent_required' };
const unknownFailure: Failed = { outcome: 'failed', failure: 'unknown' };

export function createSignUpActions(lifecycle: Lifecycle, deps: SignUpDeps): SignUpActions {
  /** The classified failure for the screen, and a log line saying which step it was and why. */
  function fail(step: string, error: unknown): Failed {
    deps.log.warn('Sign-up step failed', {
      step,
      // Firebase errors carry a code; Core's arrive wrapped by Apollo, so read it from there.
      code: errorCode(error) || toAppError(error).code,
      message: error instanceof Error ? error.message : 'unknown',
    });
    return failed(error);
  }

  /** A step refused because the session or the sign-up is not where it must be. Logged like any failure. */
  function refuse(step: string): Failed {
    deps.log.warn('Sign-up step failed', {
      step,
      code: 'wrong_state',
      message: `session is ${lifecycle.getSnapshot().state.status}, pending sign-up: ${pending || pendingGoogle ? 'yes' : 'no'}`,
    });
    return unknownFailure;
  }

  /** Held in memory only, for the verify step; never stored. */
  let pending: { firstName: string; email: string; password: string } | null = null;
  /** The Google sign-up waiting for its details. In memory only; the token is used to sign in again. */
  let pendingGoogle: { token: string; firstName: string } | null = null;

  /** Moves a guest to `upgrading`. A second call while already upgrading carries on. */
  function beginUpgrade(): boolean {
    const { status } = lifecycle.getSnapshot().state;
    return status === 'upgrading' || (status === 'guest' && lifecycle.startUpgrade());
  }

  /** Signed in again and verified: refresh the token, then ask Core to make the customer. */
  async function complete(firstName: string): Promise<SignUpOutcome> {
    try {
      await deps.refreshIdToken();
      await deps.completeSignUp({ firstName, ...CONSENT_VERSIONS });
    } catch (error) {
      // A repeat after a lost answer: Core already made the customer.
      const done = toAppError(error).code === 'already_signed_up';
      if (!done) return fail('complete_sign_up', error);
    }
    lifecycle.finishUpgrade();
    pending = null;
    pendingGoogle = null;
    return { outcome: 'completed' };
  }

  /**
   * This Google account already has its own Firebase user: switch to it (section 9's returning-user
   * path). Core then says whether it is a customer (signed in) or only ever became a guest.
   */
  async function switchToGoogleAccount(token: string): Promise<GoogleOutcome | null> {
    try {
      await lifecycle.switchAccount(() => deps.signInWithGoogleIdToken(token));
    } catch (error) {
      return fail('switch_account', error);
    }
    const { status } = lifecycle.getSnapshot().state;
    if (status === 'customer') return { outcome: 'signed_in' };
    if (status !== 'guest' || !beginUpgrade()) return refuse('after_switch_account');
    return null;
  }

  async function sendVerification(): Promise<SignUpOutcome> {
    try {
      await deps.sendVerificationEmail();
      return { outcome: 'verification_sent' };
    } catch (error) {
      return fail('send_verification', error);
    }
  }

  return {
    async startEmailSignUp({ firstName, email, password, acceptedTerms }) {
      if (!acceptedTerms) return consentRequired;
      if (!beginUpgrade()) return refuse('start_email_sign_up');
      const cleanEmail = email.trim();
      try {
        try {
          await deps.linkEmailPassword(cleanEmail, password);
        } catch (error) {
          if (!isProviderAlreadyLinked(error)) throw error;
          // An earlier try linked an email already. The newest details are the ones that count.
          await deps.unlinkPassword();
          await deps.linkEmailPassword(cleanEmail, password);
        }
        await deps.sendVerificationEmail();
      } catch (error) {
        lifecycle.abandonUpgrade();
        return fail('link_email', error);
      }
      pending = { firstName: firstName.trim(), email: cleanEmail, password };
      return { outcome: 'verification_sent' };
    },

    pendingEmail: () => pending?.email ?? null,

    resendVerification: () => (pending ? sendVerification() : Promise.resolve(refuse('resend_verification'))),

    async checkEmailVerified() {
      if (!pending) return refuse('check_email_verified');
      const { firstName, email, password } = pending;
      try {
        if (!(await deps.reloadEmailVerified())) return { outcome: 'not_verified' };
        await deps.reauthenticateWithPassword(email, password);
      } catch (error) {
        return fail('verify_or_reauth_password', error);
      }
      return complete(firstName);
    },

    async changeEmail() {
      try {
        await deps.unlinkPassword();
      } catch {
        // The next sign-up replaces whatever email is still linked, so leaving is safe.
      }
      pending = null;
      lifecycle.abandonUpgrade();
    },

    async continueWithGoogle() {
      // Pick the account before anything else: closing the picker must change nothing.
      let account: GoogleAccount | null;
      try {
        account = await deps.getGoogleAccount();
      } catch (error) {
        return fail('google_picker', error);
      }
      if (account === null) return { outcome: 'cancelled' };
      const { idToken, givenName } = account;
      if (!beginUpgrade()) return refuse('continue_with_google');

      try {
        // A Google account new to Firebase joins the guest's own user, so the guest's swipes carry over.
        await deps.linkGoogle(idToken);
      } catch (error) {
        // "Already linked" means this Firebase user has SOME Google account linked, not necessarily the
        // one just chosen (re-authenticating with another fails with auth/user-mismatch). So, as when
        // the account is taken, sign in with the chosen account instead.
        if (!isGoogleAccountTaken(error) && !isProviderAlreadyLinked(error)) {
          lifecycle.abandonUpgrade();
          return fail('link_google', error);
        }
        const switched = await switchToGoogleAccount(idToken);
        if (switched) return switched;
      }
      const firstName = givenName?.trim() ?? '';
      pendingGoogle = { token: idToken, firstName };
      return { outcome: 'needs_details', firstName };
    },

    pendingGoogleFirstName: () => pendingGoogle?.firstName ?? null,

    async finishGoogleSignUp({ firstName, acceptedTerms }) {
      if (!acceptedTerms) return consentRequired;
      if (!pendingGoogle) return refuse('finish_google_sign_up');
      try {
        // Core wants a sign-in from the last few minutes; the details step may have taken longer.
        await deps.reauthenticateWithGoogle(pendingGoogle.token);
      } catch (error) {
        return fail('reauth_google', error);
      }
      return complete(firstName.trim());
    },

    abandonGoogleSignUp() {
      if (!pendingGoogle) return;
      pendingGoogle = null;
      if (lifecycle.getSnapshot().state.status === 'upgrading') lifecycle.abandonUpgrade();
    },
  };
}
