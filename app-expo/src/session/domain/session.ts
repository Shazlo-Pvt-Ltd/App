/**
 * The session state machine (architecture section 9, ADR 0004). Pure: no React, no Firebase, no
 * I/O. The lifecycle that signs people in and out runs these rules; it never invents a state.
 *
 * Core's `Me.role` is the authority. The role held here is only a hint for what to show: Core
 * enforces every rule, so a stale role can never let someone do something Core refuses.
 */

/** Core's `Me.role`. */
export type Role = 'GUEST' | 'CUSTOMER';

/** Why the identity is being left. Each reason runs its own sequence in section 9. */
export type LeaveReason = 'sign_out' | 'account_switch' | 'deletion' | 'revoked' | 'account_deleted';

/** Why the app could not start a session. Neither one signs the person out. */
export type BootFailure = 'service_unavailable' | 'offline';

export type SessionState =
  | { status: 'initializing' }
  | { status: 'unauthenticated' }
  | { status: 'guest'; uid: string }
  | { status: 'upgrading'; uid: string }
  | { status: 'customer'; uid: string }
  | { status: 'leaving'; uid: string; reason: LeaveReason }
  | { status: 'error'; failure: BootFailure };

export type SessionEvent =
  /** `startSession` answered for this Firebase user. */
  | { type: 'booted'; uid: string; role: Role }
  | { type: 'no_firebase_user' }
  | { type: 'boot_failed'; failure: BootFailure }
  /** From `unauthenticated` (sign in anonymously) or `error` (try again). */
  | { type: 'restart' }
  /** The person began linking, verifying, re-authenticating or `completeSignUp`. */
  | { type: 'upgrade_started' }
  | { type: 'upgrade_succeeded' }
  | { type: 'upgrade_abandoned' }
  | { type: 'leave_requested'; reason: LeaveReason }
  /** The leaving sequence reached its end. */
  | { type: 'leave_finished' }
  /**
   * An account deletion that did not happen: the person cancelled, or Core refused before anything
   * changed. The same person is a customer again, on the same uid.
   */
  | { type: 'leave_aborted' };

/**
 * - `moved`: the state changed.
 * - `ignored`: an expected repeat, such as a second `revoked` from a request that was already in
 *   flight when the first one arrived. Nothing changed.
 * - `refused`: the event does not apply in this state. Nothing changed, and the caller should log it.
 */
export type TransitionOutcome = 'moved' | 'ignored' | 'refused';

export interface Transition {
  outcome: TransitionOutcome;
  state: SessionState;
}

const moved = (state: SessionState): Transition => ({ outcome: 'moved', state });
const refused = (state: SessionState): Transition => ({ outcome: 'refused', state });

export const INITIAL_STATE: SessionState = { status: 'initializing' };

export function transition(state: SessionState, event: SessionEvent): Transition {
  switch (state.status) {
    case 'initializing':
      return fromInitializing(state, event);
    case 'unauthenticated':
      return event.type === 'restart' ? moved({ status: 'initializing' }) : refused(state);
    case 'error':
      return event.type === 'restart' ? moved({ status: 'initializing' }) : refused(state);
    case 'guest':
      return fromGuest(state, event);
    case 'upgrading':
      return fromUpgrading(state, event);
    case 'customer':
      return event.type === 'leave_requested' ? moved(leaving(state.uid, event.reason)) : refused(state);
    case 'leaving':
      return fromLeaving(state, event);
  }
}

function fromInitializing(state: SessionState, event: SessionEvent): Transition {
  switch (event.type) {
    case 'booted':
      return moved(
        event.role === 'GUEST' ? { status: 'guest', uid: event.uid } : { status: 'customer', uid: event.uid },
      );
    case 'no_firebase_user':
      return moved({ status: 'unauthenticated' });
    case 'boot_failed':
      return moved({ status: 'error', failure: event.failure });
    default:
      return refused(state);
  }
}

function fromGuest(state: Extract<SessionState, { status: 'guest' }>, event: SessionEvent): Transition {
  switch (event.type) {
    case 'upgrade_started':
      return moved({ status: 'upgrading', uid: state.uid });
    case 'leave_requested':
      return moved(leaving(state.uid, event.reason));
    default:
      return refused(state);
  }
}

/**
 * Leaving is allowed here although section 9's table lists only `customer` and `guest` as the
 * next states: linking Google can fail with `credential-already-in-use`, and that returning-user
 * path is an account switch, which section 9 sends through `leaving`.
 */
function fromUpgrading(state: Extract<SessionState, { status: 'upgrading' }>, event: SessionEvent): Transition {
  switch (event.type) {
    case 'upgrade_succeeded':
      return moved({ status: 'customer', uid: state.uid });
    case 'upgrade_abandoned':
      return moved({ status: 'guest', uid: state.uid });
    case 'leave_requested':
      return moved(leaving(state.uid, event.reason));
    default:
      return refused(state);
  }
}

function fromLeaving(state: Extract<SessionState, { status: 'leaving' }>, event: SessionEvent): Transition {
  switch (event.type) {
    case 'leave_finished':
      // A new account signs in at once; every other exit ends signed out, then a fresh guest.
      return moved(state.reason === 'account_switch' ? { status: 'initializing' } : { status: 'unauthenticated' });
    // Concurrent requests can all fail `revoked`; the first reason decides and the rest are repeats.
    case 'leave_requested':
      return { outcome: 'ignored', state };
    // Only a deletion can be called off: every other leave has already let go of the identity.
    // Deletion is entered only from `customer` (the lifecycle's `beginDeletion`), so that is where it returns.
    case 'leave_aborted':
      return state.reason === 'deletion' ? moved({ status: 'customer', uid: state.uid }) : refused(state);
    default:
      return refused(state);
  }
}

function leaving(uid: string, reason: LeaveReason): SessionState {
  return { status: 'leaving', uid, reason };
}

/**
 * Whether the deck, cart and checkout may take new actions. They accept none while leaving, and
 * none without an identity. `upgrading` keeps the same uid, so swiping carries on while someone
 * waits for a verification email.
 */
export function acceptsActions(state: SessionState): boolean {
  return state.status === 'guest' || state.status === 'upgrading' || state.status === 'customer';
}

/**
 * Whether the person's unsent swipes are sent before the identity is left (section 9). Only a
 * sign-out and an account switch send them, with the owner's own token. Deletion does not: Core
 * deletes the data anyway. `revoked` and `account_deleted` do not either, because Core no longer
 * accepts the token.
 */
export function flushesSwipesBeforeLeaving(reason: LeaveReason): boolean {
  return reason === 'sign_out' || reason === 'account_switch';
}

/**
 * What a screen that needs an account (bag, orders, addresses, checkout) may show (section 9, guest
 * gating). Only a customer sees it. While the session starts or changes identity the screen waits,
 * so it neither flashes the join gate nor shows the person leaving. When the session could not start,
 * nobody knows who this is (Firebase may hold a signed-in customer), so the screen offers Try again.
 * Everyone else is asked to join.
 */
export type AccountAccess = 'allowed' | 'waiting' | 'unavailable' | 'join';

export function accountAccess(state: SessionState): AccountAccess {
  switch (state.status) {
    case 'customer':
      return 'allowed';
    case 'initializing':
    case 'leaving':
      return 'waiting';
    case 'error':
      return 'unavailable';
    default:
      return 'join';
  }
}
