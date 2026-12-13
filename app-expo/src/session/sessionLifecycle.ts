/**
 * Runs the session state machine against the real world (architecture section 9, ADR 0004):
 * signs the first guest in, asks Core for the session, and runs the sign-out sequence.
 *
 * It holds the one Apollo client for the identity that is signed in (section 9: one client per
 * identity), so a person's data in memory is dropped as soon as they leave. Firebase, Core and the
 * client are injected, which keeps this testable and keeps React and the SDKs out of it.
 *
 * Before an identity is left, `beforeLeave` gets up to BEFORE_LEAVE_TIMEOUT_MS to send what it
 * still holds (the swipe queue) with that identity's client. Not here yet: deleting the per-user
 * database, and the account deletion sequence (it needs the delete-account work's re-auth step).
 */
import {
  INITIAL_STATE,
  transition,
  type BootFailure,
  type LeaveReason,
  type Role,
  type SessionEvent,
  type SessionState,
  type TransitionOutcome,
} from './domain/session';

/** The leaves that need nothing from the person: sign-out, and Core refusing the identity. */
export type ImmediateLeaveReason = Extract<LeaveReason, 'sign_out' | 'revoked' | 'account_deleted'>;

/** How long sign-out and an account switch wait for queued swipes to be sent (section 12). */
export const BEFORE_LEAVE_TIMEOUT_MS = 3_000;

export interface ApiClient {
  stop(): void;
}

export interface LifecycleDeps<C extends ApiClient> {
  currentUid(): string | null;
  /** Anonymous sign-in, the start of every guest. Returns the new uid. */
  signInAnonymously(): Promise<string>;
  /** Signs out of Google and Firebase. */
  signOut(): Promise<void>;
  /** A client for this identity, or for no identity yet (null). */
  createClient(uid: string | null): C;
  /** Core's `startSession` through this client; answers the role Core holds. */
  startSession(client: C): Promise<Role>;
  classifyFailure(error: unknown): BootFailure;
  /** Best effort, with the leaving identity's client still in place. Never blocks the leave for long. */
  beforeLeave?(): Promise<void>;
  log: {
    warn(message: string, data?: Record<string, unknown>): void;
    error(message: string, data?: Record<string, unknown>): void;
  };
}

export interface SessionSnapshot<C> {
  state: SessionState;
  client: C;
}

export interface SessionLifecycle<C> {
  /** The same object until something changes (for `useSyncExternalStore`). */
  getSnapshot(): SessionSnapshot<C>;
  subscribe(listener: () => void): () => void;
  /** Starts, or starts over after an error. One run at a time. */
  start(): Promise<void>;
  /** Core said `no_account`: send `startSession` again for the client in use. */
  ensureSession(): Promise<void>;
  /** Runs the sign-out sequence, then starts a fresh guest. */
  leave(reason: ImmediateLeaveReason): Promise<void>;
  /**
   * A guest or customer signs in to an existing account (section 9, account switch). `signIn` does
   * the Firebase sign-in (Google credential or email and password) and resolves when it is done.
   * If it throws, the person goes back to whoever Firebase still holds, and the error is passed on.
   */
  switchAccount(signIn: () => Promise<unknown>): Promise<void>;
  /** A guest begins linking, verifying or completing sign-up. False when the state does not allow it. */
  startUpgrade(): boolean;
  /** Sign-up is complete: the same uid, the same client, now a customer. */
  finishUpgrade(): void;
  /** The person gave up or it failed for good; back to being a guest. */
  abandonUpgrade(): void;
}

export function createSessionLifecycle<C extends ApiClient>(deps: LifecycleDeps<C>): SessionLifecycle<C> {
  let snapshot: SessionSnapshot<C> = { state: INITIAL_STATE, client: deps.createClient(null) };
  const listeners = new Set<() => void>();
  let starting: Promise<void> | null = null;
  let ensuring: Promise<void> | null = null;

  function publish(next: SessionSnapshot<C>): void {
    snapshot = next;
    listeners.forEach((listener) => listener());
  }

  function dispatch(event: SessionEvent): TransitionOutcome {
    const result = transition(snapshot.state, event);
    if (result.outcome === 'refused') {
      deps.log.warn('Session event refused', { event: event.type, state: snapshot.state.status });
    }
    if (result.outcome === 'moved') publish({ ...snapshot, state: result.state });
    return result.outcome;
  }

  /** Gives `beforeLeave` its bounded chance; a failure or a timeout is logged, never thrown. */
  async function sendBeforeLeaving(): Promise<void> {
    if (!deps.beforeLeave) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), BEFORE_LEAVE_TIMEOUT_MS);
    });
    try {
      const result = await Promise.race([deps.beforeLeave().then(() => 'sent' as const), timeout]);
      if (result === 'timeout') deps.log.warn('Leaving before queued work was sent');
    } catch (error) {
      deps.log.warn('Sending before leaving failed', { message: error instanceof Error ? error.message : 'unknown' });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Stops the client in use and builds the next one, so no data crosses between identities. */
  function replaceClient(uid: string | null): C {
    snapshot.client.stop();
    const client = deps.createClient(uid);
    publish({ ...snapshot, client });
    return client;
  }

  async function run(): Promise<void> {
    if (snapshot.state.status === 'unauthenticated' || snapshot.state.status === 'error') {
      dispatch({ type: 'restart' });
    }
    if (snapshot.state.status !== 'initializing') return;
    try {
      let uid = deps.currentUid();
      if (uid === null) {
        dispatch({ type: 'no_firebase_user' });
        dispatch({ type: 'restart' });
        uid = await deps.signInAnonymously();
      }
      const client = replaceClient(uid);
      const role = await deps.startSession(client);
      dispatch({ type: 'booted', uid, role });
    } catch (error) {
      dispatch({ type: 'boot_failed', failure: deps.classifyFailure(error) });
    }
  }

  function start(): Promise<void> {
    starting ??= run().finally(() => {
      starting = null;
    });
    return starting;
  }

  return {
    getSnapshot: () => snapshot,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    start,

    ensureSession() {
      ensuring ??= deps
        .startSession(snapshot.client)
        .then(() => undefined)
        .finally(() => {
          ensuring = null;
        });
      return ensuring;
    },

    async leave(reason) {
      // Several requests can be refused together; only the first one starts the sequence.
      if (dispatch({ type: 'leave_requested', reason }) !== 'moved') return;
      // Revoked or deleted identities cannot send anything any more; sign-out still can.
      if (reason === 'sign_out') await sendBeforeLeaving();
      // Drop the person's data from memory before anything else (section 9, sign-out step 4).
      replaceClient(null);
      try {
        await deps.signOut();
      } catch (error) {
        // Firebase still holds the identity, so the next start signs the same person back in.
        deps.log.error('Sign-out failed', { message: error instanceof Error ? error.message : 'unknown' });
      }
      dispatch({ type: 'leave_finished' });
      await start();
    },

    async switchAccount(signIn) {
      if (dispatch({ type: 'leave_requested', reason: 'account_switch' }) !== 'moved') {
        throw new Error('Cannot switch account in the current state');
      }
      await sendBeforeLeaving();
      replaceClient(null);
      let failure: { error: unknown } | null = null;
      try {
        await signIn();
      } catch (error) {
        failure = { error };
      }
      // An account switch finishes into `initializing` either way. The start that follows reads
      // who Firebase holds now: the new account, or, after a failed sign-in, the same guest.
      dispatch({ type: 'leave_finished' });
      await start();
      if (failure) throw failure.error;
    },

    startUpgrade: () => dispatch({ type: 'upgrade_started' }) === 'moved',
    finishUpgrade: () => void dispatch({ type: 'upgrade_succeeded' }),
    abandonUpgrade: () => void dispatch({ type: 'upgrade_abandoned' }),
  };
}
      