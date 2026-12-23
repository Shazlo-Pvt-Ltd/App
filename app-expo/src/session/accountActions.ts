/**
 * What the account screens can ask the session to do. Signing in and out each wrap one lifecycle
 * sequence; a password reset only asks Firebase for an email. Each answers in terms a screen can
 * show, so no screen sees Firebase or the state machine.
 *
 * Google is not here: "Continue with Google" signs in or signs up in one flow (signUpActions).
 *
 * Deleting the account (S-43, architecture section 9) runs in this order:
 * 1. Only a customer can delete, and only with no order open: Core blanks the name, phone and
 *    address on every order of a deleted account, so one on its way could not be delivered. Core does
 *    not refuse this itself yet (core-asks P1 #18), so the app asks for the orders first.
 * 2. Sign in again (password, or the Google account picker) while still a customer, so a cancel or a
 *    wrong password changes nothing.
 * 3. Refresh the ID token, so Core sees the new sign-in time (it wants one under 5 minutes old).
 * 4. Enter `leaving('deletion')`.
 * 5. `accountDelete`. Core either changed nothing (the person stays a customer and sees why), deleted
 *    the account (the session signs out and a fresh guest starts), or the answer was lost. A lost
 *    answer is never resent: Core is asked who this is, and a `revoked` or `account_deleted` answer
 *    means the deletion happened. When Core cannot be asked either, the answer stays open: the next
 *    attempt asks first, and if any request meanwhile had that identity refused (the session then
 *    signed it out and started a guest), the next attempt says it was deleted.
 */
import { toAppError } from '../infrastructure/graphql/apolloErrors';
import { classifyDeleteError, classifyReauthFailure, type ReauthFailure } from './deleteAccountFailure';
import type { ApiClient, SessionLifecycle } from './sessionLifecycle';
import { classifySignInFailure, type SignInFailure } from './signInFailure';

export type SignInOutcome =
  /** Signed in, and Core has this person as a customer. */
  | { outcome: 'signed_in' }
  /** Signed in, but Core has no finished account for it (an email that never finished sign-up). */
  | { outcome: 'no_account' }
  | { outcome: 'cancelled' }
  | { outcome: 'failed'; failure: SignInFailure };

/**
 * What came of asking for a password reset email. An address with no account also reads `sent`, so
 * the screen cannot be used to find out who has an account.
 */
export type PasswordResetOutcome = 'sent' | 'invalid_email' | 'offline' | 'too_many_attempts' | 'failed';

/** How the person signs in again before deleting. An account with both uses Google (decision D12). */
export type DeletionMethod = { kind: 'password'; email: string } | { kind: 'google' };

/** What the delete dialog sends: the password typed, or a request to open Google's account picker. */
export type DeleteAccountInput = { kind: 'password'; password: string } | { kind: 'google' };

/**
 * Why the account was not deleted. In every case the person is still the same customer.
 * - `unconfirmed`: the answer was lost and Core could not be asked afterwards; the next attempt checks first.
 * - `not_signed_in`: only a customer has an account to delete.
 * - `open_orders`: an order is on its way, or a return is being decided. Nothing was asked of Firebase.
 */
export type DeleteAccountFailure =
  | 'wrong_password'
  | 'wrong_account'
  | 'too_many_attempts'
  | 'offline'
  | 'sign_in_stale'
  | 'rate_limited'
  | 'unavailable'
  | 'unconfirmed'
  | 'not_signed_in'
  | 'open_orders'
  | 'unknown';

export type DeleteAccountOutcome =
  /** The account is gone and this phone has forgotten it; a fresh guest is starting. */
  | { outcome: 'deleted' }
  /** The Google account picker was closed. Nothing happened. */
  | { outcome: 'cancelled' }
  | { outcome: 'failed'; failure: DeleteAccountFailure };

export interface AccountActions {
  signInWithEmail(email: string, password: string): Promise<SignInOutcome>;
  /** Sign in's "Forgot password?": Firebase emails a link to set a new password. The session is untouched. */
  sendPasswordReset(email: string): Promise<PasswordResetOutcome>;
  signOut(): Promise<void>;
  /** How the person signs in again before deleting, or null when the app cannot (the screen says to write to support). */
  deletionMethod(): DeletionMethod | null;
  /**
   * What stands in the way of deleting now, before the person is asked to sign in again: an open
   * order, or Core not saying whether there is one. Null when nothing does. deleteAccount checks too.
   */
  deletionBlock(): Promise<DeleteAccountFailure | null>;
  /** S-43 "Delete my account": sign in again, then delete. Never sent twice for one press. */
  deleteAccount(input: DeleteAccountInput): Promise<DeleteAccountOutcome>;
}

/** What deleting the account needs from Firebase, Google and Core. */
export interface AccountDeletionDeps<C extends ApiClient> {
  /** The signed-in user's provider ids, such as `password` and `google.com`. */
  signInMethods(): readonly string[];
  currentEmail(): string | null;
  reauthenticateWithPassword(email: string, password: string): Promise<void>;
  /** Opens Google's account picker. Null when the person closes it. */
  getGoogleAccount(): Promise<{ idToken: string } | null>;
  reauthenticateWithGoogle(idToken: string): Promise<void>;
  /** Forces a new ID token, so Core sees the fresh sign-in. */
  refreshIdToken(): Promise<void>;
  /** Whether an order is on its way or a return is being decided. Rejects when Core cannot say. */
  hasOpenOrders(client: C): Promise<boolean>;
  /** Core's `accountDelete` through this client. Never retried (operation policies). */
  accountDelete(client: C): Promise<void>;
  /** Asks Core who this is: `gone` when it refuses the identity as deleted (`revoked` or `account_deleted`). */
  probeIdentity(client: C): Promise<'alive' | 'gone'>;
  /** Where each attempt is reported: its step and codes, never the email or the password. */
  log: {
    info(message: string, data?: Record<string, unknown>): void;
    warn(message: string, data?: Record<string, unknown>): void;
  };
}

export interface AccountActionsDeps<C extends ApiClient = ApiClient> {
  signInWithEmail(email: string, password: string): Promise<string>;
  /** Firebase's `sendPasswordResetEmail`; throws its `auth/...` errors. */
  sendPasswordResetEmail(email: string): Promise<void>;
  /** Without it, the app offers no deletion (`deletionMethod` is null). */
  deletion?: AccountDeletionDeps<C>;
}

/** Reads a Firebase `auth/...` error from a password reset request. */
export function classifyPasswordResetFailure(error: unknown): PasswordResetOutcome {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  switch (code) {
    // Firebase only says this when email enumeration protection is off. Either way it reads as sent.
    case 'auth/user-not-found':
      return 'sent';
    case 'auth/invalid-email':
    case 'auth/missing-email':
      return 'invalid_email';
    case 'auth/network-request-failed':
      return 'offline';
    case 'auth/too-many-requests':
      return 'too_many_attempts';
    default:
      return 'failed';
  }
}

/** A failed re-authentication as the dialog shows it. A user Firebase no longer has reads as unknown. */
const REAUTH_FAILURES: Record<ReauthFailure, DeleteAccountFailure> = {
  wrong_password: 'wrong_password',
  wrong_account: 'wrong_account',
  too_many_attempts: 'too_many_attempts',
  offline: 'offline',
  identity_gone: 'unknown',
  unknown: 'unknown',
};

const GOOGLE_PROVIDER = 'google.com';
const PASSWORD_PROVIDER = 'password';

/** An error's code for the log (Firebase's `auth/...` or Core's), never its message. */
function codeOf(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'none';
}

type Lifecycle<C extends ApiClient> = Pick<
  SessionLifecycle<C>,
  'switchAccount' | 'leave' | 'getSnapshot' | 'subscribe' | 'beginDeletion' | 'abortDeletion' | 'finishDeletion'
>;

export function createAccountActions<C extends ApiClient>(
  lifecycle: Lifecycle<C>,
  deps: AccountActionsDeps<C>,
): AccountActions {
  /** The customer whose last deletion's answer was lost and Core could not be asked: the next attempt asks first. */
  let unconfirmedUid: string | null = null;
  /**
   * The identity Core last refused (`revoked` or `account_deleted`, from any request). Core refuses
   * an identity only once its account is deleted, and the session then signs it out and starts a
   * fresh guest, so a deletion for that identity has happened.
   */
  let refusedUid: string | null = null;

  if (deps.deletion) {
    lifecycle.subscribe(() => {
      const { state } = lifecycle.getSnapshot();
      if (state.status !== 'leaving') return;
      if (state.reason === 'revoked' || state.reason === 'account_deleted') refusedUid = state.uid;
      // Signed out or switched away: nobody is left to ask about that deletion for.
      else if (state.reason !== 'deletion' && state.uid === unconfirmedUid) unconfirmedUid = null;
    });
  }

  /** Runs the switch, then reads what Core made of the new identity. */
  async function switchTo(signIn: () => Promise<unknown>): Promise<SignInOutcome> {
    try {
      await lifecycle.switchAccount(signIn);
    } catch (error) {
      return { outcome: 'failed', failure: classifySignInFailure(error) };
    }
    const { state } = lifecycle.getSnapshot();
    switch (state.status) {
      case 'customer':
        return { outcome: 'signed_in' };
      case 'guest':
        return { outcome: 'no_account' };
      case 'error':
        return { outcome: 'failed', failure: state.failure === 'offline' ? 'offline' : 'unknown' };
      default:
        return { outcome: 'failed', failure: 'unknown' };
    }
  }

  /** Why deleting must wait, or null. Fails closed: orders that cannot be read count as in the way. */
  async function blockedBy(deletion: AccountDeletionDeps<C>): Promise<DeleteAccountFailure | null> {
    try {
      return (await deletion.hasOpenOrders(lifecycle.getSnapshot().client)) ? 'open_orders' : null;
    } catch (error) {
      deletion.log.warn('Open orders could not be checked', { code: codeOf(error) });
      return toAppError(error).kind === 'network' ? 'offline' : 'unknown';
    }
  }

  async function deleteWith(
    deletion: AccountDeletionDeps<C>,
    input: DeleteAccountInput,
  ): Promise<DeleteAccountOutcome> {
    const failed = (failure: DeleteAccountFailure, step: string, error?: unknown): DeleteAccountOutcome => {
      deletion.log.warn('Account deletion failed', {
        step,
        failure,
        code: error === undefined ? 'none' : codeOf(error),
      });
      return { outcome: 'failed', failure };
    };
    const deleted = (step: string): DeleteAccountOutcome => {
      deletion.log.info('Account deleted', { step });
      return { outcome: 'deleted' };
    };

    /** Core's answer about the identity, or `unanswered` when it could not be asked. */
    async function probe(client: C): Promise<'alive' | 'gone' | 'unanswered'> {
      try {
        return await deletion.probeIdentity(client);
      } catch (error) {
        deletion.log.warn('Account deletion check failed', { code: codeOf(error) });
        return 'unanswered';
      }
    }

    // 1. Only a customer has an account to delete.
    const { state } = lifecycle.getSnapshot();
    if (state.status !== 'customer') {
      // An earlier answer was lost, and Core has since refused that identity: the deletion went
      // through, the session signed it out, and a fresh guest is starting.
      if (unconfirmedUid !== null && unconfirmedUid === refusedUid) {
        unconfirmedUid = null;
        return deleted('refused_after_unconfirmed');
      }
      return failed('not_signed_in', 'state');
    }
    const { uid } = state;
    // A question left over from someone who has since left belongs to nobody here.
    if (unconfirmedUid !== uid) unconfirmedUid = null;

    // An attempt whose answer was lost passed this already, and may have deleted the account.
    if (unconfirmedUid === null) {
      const block = await blockedBy(deletion);
      if (block !== null) return failed(block, 'open_orders');
    }

    // 2. Sign in again while still a customer. The password is used exactly as typed.
    try {
      if (input.kind === 'password') {
        const email = deletion.currentEmail();
        if (!email) return failed('unknown', 'no_email');
        await deletion.reauthenticateWithPassword(email, input.password);
      } else {
        const account = await deletion.getGoogleAccount();
        if (account === null) {
          deletion.log.info('Account deletion cancelled', { step: 'google_picker' });
          return { outcome: 'cancelled' };
        }
        await deletion.reauthenticateWithGoogle(account.idToken);
      }
    } catch (error) {
      const reauthFailure = classifyReauthFailure(error);
      const afterUnconfirmed = unconfirmedUid !== null;
      unconfirmedUid = null;
      // Firebase no longer has the user, or the last attempt may have deleted it: ask Core before saying it failed.
      // Leaving first means a `revoked` answer to the question is a repeat, not a separate sign-out.
      if ((reauthFailure === 'identity_gone' || afterUnconfirmed) && lifecycle.beginDeletion()) {
        const answer = await probe(lifecycle.getSnapshot().client);
        if (answer === 'gone') {
          await lifecycle.finishDeletion();
          return deleted('reauth_check');
        }
        lifecycle.abortDeletion();
        // Still no answer about the earlier attempt: the next one asks again.
        if (answer === 'unanswered' && afterUnconfirmed) unconfirmedUid = uid;
      }
      return failed(REAUTH_FAILURES[reauthFailure], 'reauth', error);
    }
    unconfirmedUid = null;

    // 3. Core wants a sign-in under 5 minutes old, read from the token's auth_time.
    try {
      await deletion.refreshIdToken();
    } catch (error) {
      return failed(classifyReauthFailure(error) === 'offline' ? 'offline' : 'unknown', 'refresh_token', error);
    }

    // 4. No new actions from here, and the client stays for the deletion itself.
    if (!lifecycle.beginDeletion()) return failed('unknown', 'begin');
    const client = lifecycle.getSnapshot().client;

    /** What an `accountDelete` error means for the person: still a customer, or deleted after all. */
    async function afterDeleteError(error: unknown): Promise<DeleteAccountOutcome> {
      switch (classifyDeleteError(error)) {
        case 'sign_in_stale':
          lifecycle.abortDeletion();
          return failed('sign_in_stale', 'account_delete', error);
        case 'rate_limited':
          lifecycle.abortDeletion();
          return failed('rate_limited', 'account_delete', error);
        case 'unavailable':
          lifecycle.abortDeletion();
          return failed('unavailable', 'account_delete', error);
        case 'already_deleted':
          await lifecycle.finishDeletion();
          return deleted('already_deleted');
        case 'refused':
          lifecycle.abortDeletion();
          return failed('unknown', 'account_delete', error);
        case 'unknown_outcome': {
          const answer = await probe(client);
          if (answer === 'gone') {
            await lifecycle.finishDeletion();
            return deleted('unknown_outcome_check');
          }
          lifecycle.abortDeletion();
          if (answer === 'unanswered') {
            unconfirmedUid = uid;
            return failed('unconfirmed', 'account_delete', error);
          }
          return failed(toAppError(error).kind === 'network' ? 'offline' : 'unknown', 'account_delete', error);
        }
      }
    }

    // 5. Delete. Never sent twice: an unknown outcome is checked, not retried.
    try {
      await deletion.accountDelete(client);
    } catch (error) {
      return afterDeleteError(error);
    }
    await lifecycle.finishDeletion();
    return deleted('account_delete');
  }

  return {
    signInWithEmail: (email, password) => switchTo(() => deps.signInWithEmail(email.trim(), password)),

    // No lifecycle step: the person stays the guest they are until they sign in with the new password.
    sendPasswordReset: async (email) => {
      const address = email.trim();
      if (address === '') return 'invalid_email';
      try {
        await deps.sendPasswordResetEmail(address);
        return 'sent';
      } catch (error) {
        return classifyPasswordResetFailure(error);
      }
    },

    signOut: () => lifecycle.leave('sign_out'),

    deletionMethod() {
      if (!deps.deletion) return null;
      const methods = deps.deletion.signInMethods();
      if (methods.includes(GOOGLE_PROVIDER)) return { kind: 'google' };
      const email = deps.deletion.currentEmail();
      if (methods.includes(PASSWORD_PROVIDER) && email) return { kind: 'password', email };
      return null;
    },

    deletionBlock: async () => {
      // After an unconfirmed attempt the account may be gone already: the next attempt settles that.
      if (!deps.deletion || unconfirmedUid !== null) return null;
      return blockedBy(deps.deletion);
    },

    deleteAccount: async (input) => {
      if (!deps.deletion) return { outcome: 'failed', failure: 'unknown' };
      return deleteWith(deps.deletion, input);
    },
  };
}
