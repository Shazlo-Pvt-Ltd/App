/**
 * Reads the errors of an account deletion (architecture section 9, Account deletion). No React.
 *
 * Core deletes an account in one transaction, then refuses every token issued before that moment
 * (`revoked`) and every later token for that identity (`account_deleted`). It never revokes for any
 * other reason: `revoke_tokens_issued_before_now` has one caller, `delete_account`. So either answer
 * means the account is gone. Core's sweep removes the Firebase user up to 10 minutes later.
 */
import { toAppError } from '../infrastructure/graphql/apolloErrors';

/** Core's reason when it refused the identity because its account was deleted, otherwise null. */
export function deletedIdentityReason(error: unknown): 'revoked' | 'account_deleted' | null {
  const reason = toAppError(error).authReason;
  return reason === 'revoked' || reason === 'account_deleted' ? reason : null;
}

/** True when Core refused the identity because its account was deleted (`revoked` or `account_deleted`). */
export function isDeletedIdentityError(error: unknown): boolean {
  return deletedIdentityReason(error) !== null;
}

/**
 * Thrown by an account switch when the account signed in to was deleted. The person is a fresh
 * guest by then, so the sign-in screen can say what happened instead of showing an error page.
 */
export class IdentityDeletedError extends Error {
  constructor() {
    super('The account signed in to was deleted; a fresh guest started instead');
    this.name = 'IdentityDeletedError';
  }
}

/**
 * Why signing in again before a deletion did not work. `identity_gone` means Firebase no longer has
 * the user: Core's sweep may already have removed it after an earlier deletion.
 */
export type ReauthFailure =
  'wrong_password' | 'wrong_account' | 'too_many_attempts' | 'offline' | 'identity_gone' | 'unknown';

/** Reads a Firebase `auth/...` error from re-authentication. */
export function classifyReauthFailure(error: unknown): ReauthFailure {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'wrong_password';
    // A Google account other than the one signed in was picked.
    case 'auth/user-mismatch':
      return 'wrong_account';
    case 'auth/too-many-requests':
      return 'too_many_attempts';
    case 'auth/network-request-failed':
      return 'offline';
    case 'auth/user-not-found':
    case 'auth/user-token-expired':
    case 'auth/user-disabled':
      return 'identity_gone';
    default:
      return 'unknown';
  }
}

/**
 * What an `accountDelete` error says about the account.
 * - `sign_in_stale`, `rate_limited`, `unavailable`, `refused`: Core changed nothing.
 * - `already_deleted`: the account is gone (an earlier call committed, or this one did and a later
 *   step refused the token).
 * - `unknown_outcome`: no clear answer, and Core may have committed. Ask Core who this is before
 *   saying anything; never send the deletion again blindly.
 */
export type DeleteErrorClass =
  'sign_in_stale' | 'rate_limited' | 'unavailable' | 'already_deleted' | 'unknown_outcome' | 'refused';

export function classifyDeleteError(error: unknown): DeleteErrorClass {
  const appError = toAppError(error);
  switch (appError.code) {
    case 'sign_in_stale':
      return 'sign_in_stale';
    case 'rate_limited':
      return 'rate_limited';
    // `accountDelete` reads the revocation store strictly: when it cannot, it refuses before anything runs.
    case 'service_unavailable':
      return 'unavailable';
  }
  if (isDeletedIdentityError(appError)) return 'already_deleted';
  switch (appError.kind) {
    // Core refused with a code before changing anything; a local refusal sent nothing at all.
    case 'core':
    case 'local':
      return 'refused';
    // A lost connection, a proxy error or Core's masked "Unexpected error" can all come after the commit.
    default:
      return 'unknown_outcome';
  }
}
