/**
 * Sign-up: a guest becomes a customer on the same uid, so swipes and the database carry over
 * (architecture section 9).
 *
 * - Email: link the email and password to the guest, send the verification email, wait for the
 *   person to verify, sign in again, then `completeSignUp`.
 * - Google ("Continue with Google", the same on Sign in and on sign-up): link the chosen Google account
 *   to the guest. If that account already has its own Firebase user, switch to it instead. A Core
 *   customer is then simply signed in; otherwise the person adds a first name and an age (and a gender,
 *   if they like) and accepts the terms, and the app signs in again and calls `completeSignUp`.
 *
 * Core wants a sign-in from the last few minutes and a token that shows the verified email, which is
 * why the sign-in is repeated and the token refreshed just before `completeSignUp`. It also wants a
 * year of birth (13 or older) and the consent versions it publishes now. The age is checked here
 * first, so an email sign-up that Core would refuse never links the email.
 *
 * Consent counts only for the text the person was shown (Core's `_check_consent`). So the versions are
 * read when the person accepts the terms (Create account on the form, or on the Google details step)
 * and exactly those are sent. When Core answers `consent_outdated` the terms changed since then: the
 * person must read them and accept them again, and nothing is sent again on their behalf.
 */
import { toAppError } from '../infrastructure/graphql/apolloErrors';
import type { CompleteSignUpRequest } from './api/completeSignUp';
import type { ConsentVersions } from './consent';
import type { ApiClient, SessionLifecycle } from './sessionLifecycle';
import { classifySignUpFailure, type SignUpFailure } from './signUpFailure';

type Failed = { outcome: 'failed'; failure: SignUpFailure };

export type SignUpOutcome =
  /** The verification email was sent; the person must open it. */
  { outcome: 'verification_sent' } | { outcome: 'completed' } | { outcome: 'not_verified' } | Failed;

export type GoogleOutcome =
  /** The Google account is a Shazlo customer: signed in, nothing more to do. */
  | { outcome: 'signed_in' }
  /** Signed in with Google, but no Shazlo account yet: ask for the first name, the age and the terms. */
  | { outcome: 'needs_details'; firstName: string }
  | { outcome: 'cancelled' }
  | Failed;

/** The gender a person picks at sign-up: Female, Male or Other. It decides which collection Discover opens on. */
export type SignUpGender = 'WOMEN' | 'MEN' | 'OTHER';

export interface EmailSignUpInput {
  firstName: string;
  /** Whole years, 13 to 120. Core takes a year of birth, worked out from it. */
  age: number;
  /** Null when the person picked none; Core then stores UNSPECIFIED. */
  gender: SignUpGender | null;
  email: string;
  password: string;
  acceptedTerms: boolean;
}

export interface GoogleDetailsInput {
  firstName: string;
  /** Whole years, 13 to 120, as on the email sign-up. */
  age: number;
  gender: SignUpGender | null;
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
  /**
   * True when Core said the terms changed after the person accepted them: the verify step shows the terms
   * again, and completes only once the person accepts them (`checkEmailVerified({ acceptedTerms: true })`).
   */
  mustAcceptTermsAgain(): boolean;
  /**
   * "I have verified my email": check it, then complete sign-up. `acceptedTerms` is the person ticking the
   * terms again after they changed; it is needed only when `mustAcceptTermsAgain()`.
   */
  checkEmailVerified(input?: { acceptedTerms: boolean }): Promise<SignUpOutcome>;
  /** "Use a different email": drop the linked email and go back to being a plain guest. */
  changeEmail(): Promise<void>;
  /** The person left the verify step: forget the waiting sign-up and go back to being a plain guest. */
  abandonEmailSignUp(): void;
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
  /** The consent versions Core publishes now (`publicConfig`). Read only when the person accepts the terms. */
  consentVersions(): Promise<ConsentVersions>;
  completeSignUp(input: CompleteSignUpRequest): Promise<void>;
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
const consentOutdated: Failed = { outcome: 'failed', failure: 'consent_outdated' };
const unknownFailure: Failed = { outcome: 'failed', failure: 'unknown' };

/** Core's minimum age (shazlo/users/age.py, MINIMUM_AGE_YEARS). */
const MIN_AGE_YEARS = 13;
/** The oldest age the app takes. Core refuses a year of birth before 1900. */
const MAX_AGE_YEARS = 120;

const tooYoung: Failed = { outcome: 'failed', failure: 'too_young' };
const invalidAge: Failed = { outcome: 'failed', failure: 'invalid_age' };

/** Null when Core will take the age; otherwise why not. Checked before anything is linked or sent. */
function ageProblem(age: number): Failed | null {
  if (!Number.isInteger(age) || age < 1 || age > MAX_AGE_YEARS) return invalidAge;
  return age < MIN_AGE_YEARS ? tooYoung : null;
}

/**
 * The year of birth sent for an age. Core counts the youngest age a year allows (current year − year
 * of birth − 1), so the year sent is current year − age − 1: someone who is 13 now passes, and the year
 * is at most one out.
 */
function birthYearFor(age: number): number {
  return new Date().getFullYear() - age - 1;
}

/** What `completeSignUp` needs besides the consent versions, held from the form until the account is made. */
type Details = Omit<CompleteSignUpRequest, 'termsVersion' | 'privacyVersion'>;

function detailsFrom(firstName: string, age: number, gender: SignUpGender | null): Details {
  return {
    firstName: firstName.trim(),
    birthYear: birthYearFor(age),
    gender: gender ?? 'UNSPECIFIED',
  };
}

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

  /**
   * Held in memory only, for the verify step; never stored. `consent` holds the versions the person
   * accepted on the form, and is null once Core said the terms changed since: they must accept again.
   */
  let pending: { details: Details; email: string; password: string; consent: ConsentVersions | null } | null = null;
  /** The verify step's check is on its way. Leaving meanwhile waits for its answer, as with `finishingGoogle`. */
  let checkingEmail: { left: boolean } | null = null;
  /** The Google sign-up waiting for its details. In memory only; the token is used to sign in again. */
  let pendingGoogle: { token: string; firstName: string } | null = null;
  /**
   * The Google sign-up's request is on its way. Leaving meanwhile (a link opened another screen, say)
   * waits for the answer: Core may have made the customer, and the session must follow it.
   */
  let finishingGoogle: { left: boolean } | null = null;

  /**
   * The email stays linked to the guest in Firebase, exactly as when the app restarts at this step: the
   * person may still sign in with it, and the next sign-up here replaces it.
   */
  function abandonEmail(): void {
    if (!pending) return;
    pending = null;
    if (lifecycle.getSnapshot().state.status === 'upgrading') lifecycle.abandonUpgrade();
  }

  function abandonGoogle(): void {
    if (!pendingGoogle) return;
    pendingGoogle = null;
    if (lifecycle.getSnapshot().state.status === 'upgrading') lifecycle.abandonUpgrade();
  }

  /** A guest can sign up; someone still `upgrading` (the verify step's check is on its way) can start again. */
  function canSignUp(): boolean {
    const { status } = lifecycle.getSnapshot().state;
    return status === 'guest' || status === 'upgrading';
  }

  /** Moves a guest to `upgrading`. A second call while already upgrading carries on. */
  function beginUpgrade(): boolean {
    const { status } = lifecycle.getSnapshot().state;
    return status === 'upgrading' || (status === 'guest' && lifecycle.startUpgrade());
  }

  /**
   * The versions in force as the person accepts the terms, read at that moment. A failure is the
   * screen's to show, before anything else happens.
   */
  async function readAcceptedVersions(): Promise<ConsentVersions | Failed> {
    try {
      return await deps.consentVersions();
    } catch (error) {
      return fail('consent_versions', error);
    }
  }

  /**
   * Signed in again and verified: refresh the token, then ask Core to make the customer with exactly the
   * versions the person accepted. Core answers `consent_outdated` if the terms changed since; that is
   * passed on, never retried with newer versions the person has not seen.
   */
  async function complete(details: Details, consent: ConsentVersions): Promise<SignUpOutcome> {
    try {
      await deps.refreshIdToken();
      await deps.completeSignUp({ ...details, ...consent });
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
    async startEmailSignUp({ firstName, age, gender, email, password, acceptedTerms }) {
      if (!acceptedTerms) return consentRequired;
      // Before the email is linked: Core would refuse this age only after the person verified it.
      const ageRefusal = ageProblem(age);
      if (ageRefusal) return ageRefusal;
      if (!canSignUp()) return refuse('start_email_sign_up');
      // The terms the person accepts now. Read before the email is linked, so a failure leaves nothing to undo.
      const consent = await readAcceptedVersions();
      if ('outcome' in consent) return consent;
      if (!beginUpgrade()) return refuse('start_email_sign_up');
      // This sign-up takes over now: an older check still on its way must not end it when it answers.
      pending = null;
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
      pending = { details: detailsFrom(firstName, age, gender), email: cleanEmail, password, consent };
      return { outcome: 'verification_sent' };
    },

    pendingEmail: () => pending?.email ?? null,

    resendVerification: () => (pending ? sendVerification() : Promise.resolve(refuse('resend_verification'))),

    mustAcceptTermsAgain: () => pending !== null && pending.consent === null,

    async checkEmailVerified(input) {
      const acceptedTerms = input?.acceptedTerms === true;
      if (!pending) return refuse('check_email_verified');
      const waiting = pending;
      const request = { left: false };
      checkingEmail = request;
      try {
        let { consent } = waiting;
        if (consent === null) {
          // The terms changed since the person accepted them. Only the person accepting them again counts:
          // the versions are never read and sent on their behalf.
          if (!acceptedTerms) return consentOutdated;
          const read = await readAcceptedVersions();
          if ('outcome' in read) return read;
          consent = read;
          waiting.consent = read;
        }
        const { details, email, password } = waiting;
        try {
          if (!(await deps.reloadEmailVerified())) return { outcome: 'not_verified' };
          await deps.reauthenticateWithPassword(email, password);
        } catch (error) {
          return fail('verify_or_reauth_password', error);
        }
        const outcome = await complete(details, consent);
        // Accepted versions Core no longer takes count for nothing: the person must accept the new terms.
        if (outcome.outcome === 'failed' && outcome.failure === 'consent_outdated') waiting.consent = null;
        return outcome;
      } finally {
        // Only its own marker: a newer check may be running.
        if (checkingEmail === request) checkingEmail = null;
        // Left before the answer: a sign-up that did not go through is dropped now, but never a newer one.
        if (request.left && pending === waiting) abandonEmail();
      }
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

    abandonEmailSignUp() {
      if (checkingEmail) checkingEmail.left = true;
      else abandonEmail();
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
      // As in `startEmailSignUp`: an email check still on its way must not end this sign-up.
      pending = null;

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

    async finishGoogleSignUp({ firstName, age, gender, acceptedTerms }) {
      if (!acceptedTerms) return consentRequired;
      const ageRefusal = ageProblem(age);
      if (ageRefusal) return ageRefusal;
      if (!pendingGoogle) return refuse('finish_google_sign_up');
      const { token } = pendingGoogle;
      const request = { left: false };
      finishingGoogle = request;
      try {
        // The terms the person accepts on this step, read as they submit it and before signing in again.
        // If Core says they changed, the screen unticks the box: a new submit is a new acceptance.
        const consent = await readAcceptedVersions();
        if ('outcome' in consent) return consent;
        try {
          // Core wants a sign-in from the last few minutes; the details step may have taken longer.
          await deps.reauthenticateWithGoogle(token);
        } catch (error) {
          return fail('reauth_google', error);
        }
        return await complete(detailsFrom(firstName, age, gender), consent);
      } finally {
        finishingGoogle = null;
        // Left before the answer: a sign-up that did not go through is dropped now.
        if (request.left) abandonGoogle();
      }
    },

    abandonGoogleSignUp() {
      if (finishingGoogle) finishingGoogle.left = true;
      else abandonGoogle();
    },
  };
}
