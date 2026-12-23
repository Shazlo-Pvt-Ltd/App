/**
 * The link chain's `AuthPort` (architecture section 10), built over React Native Firebase.
 *
 * Firebase owns the credentials (ADR 0004); this only reads them. The logic lives here, free
 * of native imports, so it is unit-tested; `firebase.ts` binds it to the real modules.
 */
import type { AuthPort } from '../graphql/links';
import { logger } from '../monitoring/logger';

/** The few Firebase calls the port needs. */
export interface FirebaseAuthDeps {
  currentUid(): string | null;
  /** `getIdToken(user, forceRefresh)` for the signed-in user; throws when no one is signed in. */
  getIdToken(forceRefresh: boolean): Promise<string>;
  /** An App Check token from the configured provider. */
  getAppCheckToken(): Promise<string>;
  /** Firebase's `sendPasswordResetEmail(auth, email)`. Throws Firebase's `auth/...` errors as they are. */
  sendPasswordResetEmail(email: string): Promise<void>;
}

/**
 * The link chain's port, plus the one Firebase call that needs no signed-in user: the email with a
 * link to set a new password (Sign in's "Forgot password?"). Firebase sends it, not Core.
 */
export interface FirebaseAuthPort extends AuthPort {
  sendPasswordResetEmail(email: string): Promise<void>;
}

/** App Check must never hold a request up (it is not enforced until B7b, section 14). */
export const APP_CHECK_TIMEOUT_MS = 3_000;

export function createFirebaseAuthPort(
  deps: FirebaseAuthDeps,
  appCheckTimeoutMs = APP_CHECK_TIMEOUT_MS,
): FirebaseAuthPort {
  let refreshing: Promise<void> | null = null;
  let appCheckFailureLogged = false;

  return {
    currentUid: () => deps.currentUid(),

    getIdToken: async () => (deps.currentUid() === null ? null : deps.getIdToken(false)),

    // Several requests can fail with `expired` together; they share one forced refresh.
    refreshIdToken: () => {
      refreshing ??= deps
        .getIdToken(true)
        .then(() => undefined)
        .finally(() => {
          refreshing = null;
        });
      return refreshing;
    },

    getAppCheckToken: async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), appCheckTimeoutMs);
      });
      try {
        return await Promise.race([deps.getAppCheckToken(), timeout]);
      } catch (error) {
        // Logged once per client: a device without Play Integrity would otherwise log on every request.
        if (!appCheckFailureLogged) {
          appCheckFailureLogged = true;
          logger.warn('App Check token unavailable', { message: error instanceof Error ? error.message : 'unknown' });
        }
        return null;
      } finally {
        clearTimeout(timer);
      }
    },

    sendPasswordResetEmail: (email) => deps.sendPasswordResetEmail(email),
  };
}
