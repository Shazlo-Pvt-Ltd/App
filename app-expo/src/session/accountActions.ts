/**
 * What the account screens can ask the session to do. Each action wraps one lifecycle sequence
 * and answers in terms a screen can show, so no screen sees Firebase or the state machine.
 */
import type { ApiClient, SessionLifecycle } from './sessionLifecycle';
import { classifySignInFailure, type SignInFailure } from './signInFailure';

export type SignInOutcome =
  /** Signed in, and Core has this person as a customer. */
  | { outcome: 'signed_in' }
  /** Signed in, but Core has no finished account for it: the person must join first. */
  | { outcome: 'no_account' }
  | { outcome: 'cancelled' }
  | { outcome: 'failed'; failure: SignInFailure };

export interface AccountActions {
  signInWithGoogle(): Promise<SignInOutcome>;
  signInWithEmail(email: string, password: string): Promise<SignInOutcome>;
  signOut(): Promise<void>;
}

export interface AccountActionsDeps {
  /** Opens Google's account picker. Null when the person cancels. */
  getGoogleIdToken(): Promise<string | null>;
  signInWithGoogleIdToken(idToken: string): Promise<string>;
  signInWithEmail(email: string, password: string): Promise<string>;
}

type Lifecycle = Pick<SessionLifecycle<ApiClient>, 'switchAccount' | 'leave' | 'getSnapshot'>;

export function createAccountActions(lifecycle: Lifecycle, deps: AccountActionsDeps): AccountActions {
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

  return {
    async signInWithGoogle() {
      // Pick the account before leaving the guest: cancelling the picker must change nothing.
      let idToken: string | null;
      try {
        idToken = await deps.getGoogleIdToken();
      } catch (error) {
        return { outcome: 'failed', failure: classifySignInFailure(error) };
      }
      if (idToken === null) return { outcome: 'cancelled' };
      return switchTo(() => deps.signInWithGoogleIdToken(idToken));
    },

    signInWithEmail: (email, password) => switchTo(() => deps.signInWithEmail(email.trim(), password)),

    signOut: () => lifecycle.leave('sign_out'),
  };
}
