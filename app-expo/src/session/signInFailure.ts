/** Why a sign-in did not work, in the terms the sign-in screen has a message for. */
export type SignInFailure =
  'wrong_credentials' | 'invalid_email' | 'account_disabled' | 'too_many_attempts' | 'offline' | 'unknown';

/**
 * Reads a Firebase `auth/...` error code. Firebase gives one answer for a wrong password and for an
 * email with no account (email enumeration protection), so the two cannot be told apart here.
 */
export function classifySignInFailure(error: unknown): SignInFailure {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'wrong_credentials';
    case 'auth/invalid-email':
      return 'invalid_email';
    case 'auth/user-disabled':
      return 'account_disabled';
    case 'auth/too-many-requests':
      return 'too_many_attempts';
    case 'auth/network-request-failed':
      return 'offline';
    default:
      return 'unknown';
  }
}
