/**
 * Runs the session state machine against the real world (architecture section 9, ADR 0004):
 * signs the first guest in, asks Core for the session, and runs the sign-out sequence.
 *
 * It holds the one Apollo client for the identity that is signed in (section 9: one client per
 * identity), so a person's data in memory is dropped as soon as they leave. Firebase, Core and the
 * client are injected, which keeps this testable and keeps React and the SDKs out of it.
 *
 * Not here yet, because the pieces they need do not exist yet: flushing the swipe queue, closing
 * and deleting the per-user database, and the account-switch and deletion sequences (those two
 * join the sign-in and delete-account work).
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
  };
}
