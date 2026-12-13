import { toAppError } from '../infrastructure/graphql/apolloErrors';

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
  | 'unknown';

/** Firebase errors carry an `auth/...` code; anything else came through Apollo from Core. */
export function classifySignUpFailure(error: unknown): SignUpFailure {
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
    default:
      return 'unknown';
  }
}
