/**
 * Runs the session state machine against the real world (architecture section 9, ADR 0004):
 * signs the first guest in, asks Core for the session, and runs the sign-out sequence.
 *
 * It holds the one Apollo client for the identity that is signed in (section 9: one client per
 * identity), so a person's data in memory is dropped as soon as they leave. Firebase, Core and the
 * client are injected, which keeps this testable and keeps React and the SDKs out of it.
 *
 * Before an identity is left, `beforeLeave` gets up to BEFORE_LEAVE_TIMEOUT_MS to send what it
 * still holds (the swipe queue) with that identity's client.
 *
 * Account deletion (section 9) is run by the account actions in three steps here:
 * - `beginDeletion`, once the person has signed in again while still a customer: enter
 *   `leaving('deletion')` with the client still in place, and send nothing more. From then on a
 *   `revoked` answer to a request that was already in flight is a repeat, not a second sign-out.
 * - `abortDeletion` when Core changed nothing: the same customer again, on the same client.
 * - `finishDeletion` once the account is gone: stop the client, sign out, close the identity's
 *   database (the swipe queue host does it when the state leaves the uid), delete everything this
 *   phone kept for it, then start a fresh guest without waiting for Core.
 *
 * A deleted identity never ends on the error screen. Core refuses it with `revoked` or
 * `account_deleted`; the app may still hold it when it was killed between Core's commit and the
 * sign-out, when that sign-out failed, or when the person signed in to it again before Core's sweep
 * removed the Firebase user. Starting up then signs it out, deletes its data and starts a guest.
 */
import { deletedIdentityReason, IdentityDeletedError } from './deleteAccountFailure';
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
  /**
   * Deletes everything this phone keeps for the uid: its database file and key, and its remembered
   * collection. Called once that database is closed. A failure is logged and never blocks.
   */
  destroyUserData?(uid: string): Promise<void>;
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
  /**
   * Starts over only after a start that failed (`error`); nothing in any other state. For the
   * person's Try again and for coming back to the front, never for a timer.
   */
  retryStart(): Promise<void>;
  /** Core said `no_account`: send `startSession` again for the client in use. */
  ensureSession(): Promise<void>;
  /**
   * Runs the sign-out sequence, then starts a fresh guest. `fromUid` is the identity of the client
   * whose request Core refused: when it is not the identity signed in now, the answer came late for
   * someone who has already left, and nothing happens.
   */
  leave(reason: ImmediateLeaveReason, fromUid?: string | null): Promise<void>;
  /**
   * A guest or customer signs in to an existing account (section 9, account switch). `signIn` does
   * the Firebase sign-in (Google credential or email and password) and resolves when it is done.
   * A guest left behind that way is abandoned (ADR 0009): what the phone kept for them is deleted.
   * If it throws, the person goes back to whoever Firebase still holds, and the error is passed on.
   * If the account signed in to was deleted, the person ends as a fresh guest and
   * `IdentityDeletedError` is thrown.
   */
  switchAccount(signIn: () => Promise<unknown>): Promise<void>;
  /** A guest begins linking, verifying or completing sign-up. False when the state does not allow it. */
  startUpgrade(): boolean;
  /** Sign-up is complete: the same uid, the same client, now a customer. */
  finishUpgrade(): void;
  /** The person gave up or it failed for good; back to being a guest. */
  abandonUpgrade(): void;
  /**
   * A customer who has just signed in again is about to be deleted: enter `leaving('deletion')`.
   * The client stays, for `accountDelete`, and no swipes are sent. False for anyone but a customer.
   */
  beginDeletion(): boolean;
  /** Core changed nothing: the same customer again, with the same client. */
  abortDeletion(): void;
  /**
   * The account is gone: stop the client, sign out, delete what the phone kept for the identity,
   * then start a fresh guest. Resolves once the data is gone, without waiting for that guest.
   */
  finishDeletion(): Promise<void>;
}

/** The identity a state holds, or null. */
function uidOf(state: SessionState): string | null {
  switch (state.status) {
    case 'guest':
    case 'upgrading':
    case 'customer':
    case 'leaving':
      return state.uid;
    default:
      return null;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown';
}

export function createSessionLifecycle<C extends ApiClient>(deps: LifecycleDeps<C>): SessionLifecycle<C> {
  let snapshot: SessionSnapshot<C> = { state: INITIAL_STATE, client: deps.createClient(null) };
  const listeners = new Set<() => void>();
  let starting: Promise<void> | null = null;
  let ensuring: Promise<void> | null = null;
  /** Whether the last start found a deleted identity and started a fresh guest instead. */
  let bootFoundDeletedIdentity = false;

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
      deps.log.warn('Sending before leaving failed', { message: messageOf(error) });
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

  /**
   * Google then Firebase; Firebase is signed out even when Google fails. A Firebase failure is
   * logged: Firebase then still holds the identity.
   */
  async function signOutLogged(): Promise<void> {
    try {
      await deps.signOut();
    } catch (error) {
      deps.log.error('Sign-out failed', { message: messageOf(error) });
    }
  }

  /** Deletes what the phone kept for an identity that is gone for good. A failure never blocks. */
  async function destroyDataOf(uid: string): Promise<void> {
    if (!deps.destroyUserData) return;
    try {
      await deps.destroyUserData(uid);
    } catch (error) {
      deps.log.error('Deleting the data kept for an identity failed', { message: messageOf(error) });
    }
  }

  async function run(): Promise<void> {
    if (snapshot.state.status === 'unauthenticated' || snapshot.state.status === 'error') {
      dispatch({ type: 'restart' });
    }
    if (snapshot.state.status !== 'initializing') return;
    bootFoundDeletedIdentity = false;
    for (;;) {
      let uid: string | null = null;
      try {
        uid = deps.currentUid();
        if (uid === null) {
          dispatch({ type: 'no_firebase_user' });
          dispatch({ type: 'restart' });
          uid = await deps.signInAnonymously();
        }
        const client = replaceClient(uid);
        const role = await deps.startSession(client);
        dispatch({ type: 'booted', uid, role });
        return;
      } catch (error) {
        // Core refused an identity whose account was deleted. Once per run: a second refusal is an error, not a loop.
        const deletedReason = deletedIdentityReason(error);
        if (uid !== null && !bootFoundDeletedIdentity && deletedReason !== null) {
          bootFoundDeletedIdentity = true;
          deps.log.warn('Signed-in identity was deleted; starting a fresh guest', { reason: deletedReason });
          replaceClient(null);
          await signOutLogged();
          await destroyDataOf(uid);
          dispatch({ type: 'no_firebase_user' });
          dispatch({ type: 'restart' });
          continue;
        }
        dispatch({ type: 'boot_failed', failure: deps.classifyFailure(error) });
        return;
      }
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

    retryStart: () => (snapshot.state.status === 'error' ? start() : Promise.resolve()),

    ensureSession() {
      ensuring ??= deps
        .startSession(snapshot.client)
        .then(() => undefined)
        .finally(() => {
          ensuring = null;
        });
      return ensuring;
    },

    async leave(reason, fromUid) {
      const uid = uidOf(snapshot.state);
      // A late refusal for an identity already left (the deleted one, say) must not sign out whoever is here now.
      if (fromUid !== undefined && (uid === null || fromUid !== uid)) {
        deps.log.warn('Leave for an identity no longer signed in ignored', { reason });
        return;
      }
      // Several requests can be refused together; only the first one starts the sequence.
      if (dispatch({ type: 'leave_requested', reason }) !== 'moved' || uid === null) return;
      // Revoked or deleted identities cannot send anything any more; sign-out still can.
      if (reason === 'sign_out') await sendBeforeLeaving();
      // Drop the person's data from memory before anything else (section 9, sign-out step 4).
      replaceClient(null);
      // If this fails, Firebase still holds the identity, so the next start signs the same person back in.
      await signOutLogged();
      dispatch({ type: 'leave_finished' });
      // Core revokes only when an account is deleted, so this identity's data is never needed again.
      if (reason === 'revoked' || reason === 'account_deleted') await destroyDataOf(uid);
      await start();
    },

    async switchAccount(signIn) {
      const before = snapshot.state;
      // Both are guests to Core: `upgrading` is a guest part of the way through signing up.
      const guestUid = before.status === 'guest' || before.status === 'upgrading' ? before.uid : null;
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
      // Leaving `leaving` also makes the swipe queue host close the guest's database at once.
      dispatch({ type: 'leave_finished' });
      // Only once someone else is signed in: after a failed sign-in this guest carries on.
      const now = deps.currentUid();
      if (guestUid !== null && now !== null && now !== guestUid) await destroyDataOf(guestUid);
      await start();
      if (failure) throw failure.error;
      // The account signed in to was deleted: the start signed it out, and the person is a fresh guest.
      if (bootFoundDeletedIdentity) throw new IdentityDeletedError();
    },

    startUpgrade: () => dispatch({ type: 'upgrade_started' }) === 'moved',
    finishUpgrade: () => void dispatch({ type: 'upgrade_succeeded' }),
    abandonUpgrade: () => void dispatch({ type: 'upgrade_abandoned' }),

    beginDeletion() {
      // The state machine lets a guest leave too; only a customer has an account to delete.
      if (snapshot.state.status !== 'customer') {
        deps.log.warn('Session event refused', { event: 'begin_deletion', state: snapshot.state.status });
        return false;
      }
      return dispatch({ type: 'leave_requested', reason: 'deletion' }) === 'moved';
    },

    abortDeletion: () => void dispatch({ type: 'leave_aborted' }),

    async finishDeletion() {
      const { state } = snapshot;
      if (state.status !== 'leaving' || state.reason !== 'deletion') {
        deps.log.warn('Session event refused', { event: 'finish_deletion', state: state.status });
        return;
      }
      const { uid } = state;
      // Stops the old client, so nothing more is sent or kept in memory for the deleted identity.
      replaceClient(null);
      await signOutLogged();
      // Now `unauthenticated`: the swipe queue host closes this uid's database at once.
      dispatch({ type: 'leave_finished' });
      await destroyDataOf(uid);
      // Not awaited: the deletion is done, and a slow network must not keep the person waiting for the guest.
      start().catch((error: unknown) => {
        deps.log.error('Starting a guest after the deletion failed', { message: messageOf(error) });
      });
    },
  };
}
