import { toAppError } from '../infrastructure/graphql/apolloErrors';
import type { BootFailure } from './domain/session';

const FIREBASE_OFFLINE_CODE = 'auth/network-request-failed';

/**
 * Why the app could not start a session. Neither answer signs anyone out (section 9): `offline`
 * means no network reached either Firebase or Core; everything else is shown as Core or the
 * sign-in service being unavailable.
 */
export function classifyBootFailure(error: unknown): BootFailure {
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  // Firebase errors carry an `auth/...` code. `toAppError` would call any unknown error a network one.
  if (code.startsWith('auth/')) return code === FIREBASE_OFFLINE_CODE ? 'offline' : 'service_unavailable';
  return toAppError(error).kind === 'network' ? 'offline' : 'service_unavailable';
}
