/**
 * Sign-up: a guest becomes a customer on the same uid, so swipes and the database carry over
 * (architecture section 9).
 *
 * - Email: link the email and password to the guest, send the verification email, wait for the
 *   person to verify, sign in again, then `completeSignUp`.
 * - Google: link Google, sign in again, then `completeSignUp`. A Google account that already has a
 *   Shazlo account takes the account-switch path instead.
 *
 * Core wants a sign-in from the last few minutes and a token that shows the verified email, which is
 * why the sign-in is repeated and the token refreshed just before `completeSignUp`.
 */
import { toAppError } from '../infrastructure/graphql/apolloErrors';
import { CONSENT_VERSIONS } from './consent';
import type { ApiClient, SessionLifecycle } from './sessionLifecycle';
import { classifySignUpFailure, type SignUpFailure } from './signUpFailure';

export type SignUpOutcome =
  /** The verification email was sent; the person must open it. */
  | { outcome: 'verification_sent' }
  | { outcome: 'completed' }
  /** The Google account already has a Shazlo account; the person is now signed in to it. */
  | { outcome: 'existing_account' }
  | { outcome: 'not_verified' }
  | { outcome: 'cancelled' }
  | { outcome: 'failed'; failure: SignUpFailure };

export interface EmailSignUpInput {
  firstName: string;
  email: string;
  password: string;
  acceptedTerms: boolean;
}

export interface GoogleSignUpInput {
  firstName: string;
  acceptedTerms: boolean;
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
  signUpWithGoogle(input: GoogleSignUpInput): Promise<SignUpOutcome>;
}

export interface SignUpDeps {
  getGoogleIdToken(): Promise<string | null>;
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
}

type Lifecycle = Pick<
  SessionLifecycle<ApiClient>,
  'getSnapshot' | 'startUpgrade' | 'finishUpgrade' | 'abandonUpgrade' | 'switchAccount'
>;

function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
}

const failed = (error: unknown): SignUpOutcome => ({ outcome: 'failed', failure: classifySignUpFailure(error) });
const consentRequired: SignUpOutcome = { outcome: 'failed', failure: 'consent_required' };
const unknownFailure: SignUpOutcome = { outcome: 'failed', failure: 'unknown' };

export function createSignUpActions(lifecycle: Lifecycle, deps: SignUpDeps): SignUpActions {
  /** Held in memory only, for the verify step; never stored. */
  let pending: { firstName: string; email: string; password: string } | null = null;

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
      if (!done) return failed(error);
    }
    lifecycle.finishUpgrade();
    pending = null;
    return { outcome: 'completed' };
  }

  async function sendVerification(): Promise<SignUpOutcome> {
    try {
      await deps.sendVerificationEmail();
      return { outcome: 'verification_sent' };
    } catch (error) {
      return failed(error);
    }
  }

  return {
    async startEmailSignUp({ firstName, email, password, acceptedTerms }) {
      if (!acceptedTerms) return consentRequired;
      if (!beginUpgrade()) return unknownFailure;
      const cleanEmail = email.trim();
      try {
        try {
          await deps.linkEmailPassword(cleanEmail, password);
        } catch (error) {
          if (errorCode(error) !== 'auth/provider-already-linked') throw error;
          // An earlier try linked an email already. The newest details are the ones that count.
          await deps.unlinkPassword();
          await deps.linkEmailPassword(cleanEmail, password);
        }
        await deps.sendVerificationEmail();
      } catch (error) {
        lifecycle.abandonUpgrade();
        return failed(error);
      }
      pending = { firstName: firstName.trim(), email: cleanEmail, password };
      return { outcome: 'verification_sent' };
    },

    pendingEmail: () => pending?.email ?? null,

    resendVerification: () => (pending ? sendVerification() : Promise.resolve(unknownFailure)),

    async checkEmailVerified() {
      if (!pending) return unknownFailure;
      const { firstName, email, password } = pending;
      try {
        if (!(await deps.reloadEmailVerified())) return { outcome: 'not_verified' };
        await deps.reauthenticateWithPassword(email, password);
      } catch (error) {
        return failed(error);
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

    async signUpWithGoogle({ firstName, acceptedTerms }) {
      if (!acceptedTerms) return consentRequired;
      let idToken: string | null;
      try {
        idToken = await deps.getGoogleIdToken();
      } catch (error) {
        return failed(error);
      }
      if (idToken === null) return { outcome: 'cancelled' };
      const token = idToken;
      if (!beginUpgrade()) return unknownFailure;

      try {
        await deps.linkGoogle(token);
      } catch (error) {
        const code = errorCode(error);
        if (code === 'auth/credential-already-in-use') {
          // This Google account is a Shazlo account already: sign in to it instead.
          try {
            await lifecycle.switchAccount(() => deps.signInWithGoogleIdToken(token));
          } catch (switchError) {
            return failed(switchError);
          }
          return lifecycle.getSnapshot().state.status === 'customer' ? { outcome: 'existing_account' } : unknownFailure;
        }
        // Linked by an earlier try: carry on to completing it.
        if (code !== 'auth/provider-already-linked') {
          lifecycle.abandonUpgrade();
          return failed(error);
        }
      }

      try {
        await deps.reauthenticateWithGoogle(token);
      } catch (error) {
        lifecycle.abandonUpgrade();
        return failed(error);
      }
      const result = await complete(firstName.trim());
      if (result.outcome === 'failed') lifecycle.abandonUpgrade();
      return result;
    },
  };
}
