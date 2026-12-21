import { toAppError } from '../infrastructure/graphql/apolloErrors';
import { IdentityDeletedError } from './deleteAccountFailure';

/** Why a sign-up step did not work, in the terms the sign-up screens have a message for. */
export type SignUpFailure =
  | 'email_in_use'
  | 'weak_password'
  | 'invalid_email'
  | 'too_many_attempts'
  | 'offline'
  /** Core: another account already holds this email. */
  | 'account_exists'
  | 'consent_required'
  /** Core: under 13, the minimum age (counted from the year of birth the age gives). */
  | 'too_young'
  /** Not a whole number of years Core can take, or Core refused the year of birth it gives. */
  | 'invalid_age'
  /** Core: the terms changed since the person accepted them; they must accept the new ones. */
  | 'consent_outdated'
  | 'unknown';

/** Firebase errors carry an `auth/...` code; anything else came through Apollo from Core. */
export function classifySignUpFailure(error: unknown): SignUpFailure {
  // Google sign-in found an account deleted minutes ago: the person is a fresh guest, not offline.
  if (error instanceof IdentityDeletedError) return 'unknown';
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  if (code.startsWith('auth/')) {
    switch (code) {
      case 'auth/email-already-in-use':
        return 'email_in_use';
      case 'auth/weak-password':
        return 'weak_password';
      case 'auth/invalid-email':
        return 'invalid_email';
      case 'auth/too-many-requests':
        return 'too_many_attempts';
      case 'auth/network-request-failed':
        return 'offline';
      default:
        return 'unknown';
    }
  }
  const appError = toAppError(error);
  if (appError.kind === 'network') return 'offline';
  if (appError.kind !== 'core') return 'unknown';
  switch (appError.code) {
    case 'account_exists':
    case 'email_taken':
    case 'phone_taken':
      return 'account_exists';
    case 'consent_required':
      return 'consent_required';
    case 'age_below_minimum':
      return 'too_young';
    case 'consent_outdated':
      return 'consent_outdated';
    case 'validation_error':
      return refusesField(appError.extra, 'birthYear') ? 'invalid_age' : 'unknown';
    default:
      return 'unknown';
  }
}

/** Core names each refused input in `extra.fields`, for example `{ birthYear: 'Enter the year you were born' }`. */
function refusesField(extra: Readonly<Record<string, unknown>>, field: string): boolean {
  const fields = extra.fields;
  return typeof fields === 'object' && fields !== null && field in fields;
}
