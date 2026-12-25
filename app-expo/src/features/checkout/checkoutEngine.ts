/**
 * Checkout against B21 for one identity (architecture section 11.2). One engine per signed-in
 * person, on that person's database; it is disposed when the identity changes.
 *
 * - Every phase change is written to the pointer before the request it describes is sent.
 * - When a request gets no usable answer, the engine asks Core how the attempt stands and does
 *   what the reconciliation table says. Core's answer always wins.
 * - Rule 1, the fence: no new start key while an earlier attempt could still place an order; it
 *   is cancelled first, and if it had already placed one, that order is shown instead.
 * - Rule 2: `idempotency_conflict` names an attempt; it is fenced, then a new key is used.
 * - Rule 3: `attempt_closed` is final; that attempt is never sent again, and the bag is fetched fresh.
 * - Rule 4: Stop says "stopped" only when Core answers that the attempt is cancelled.
 */
import type { AppError } from '../../infrastructure/graphql/errors';
import { fullJitterDelayMs } from '../../lib/backoff';
import type { CheckoutCore, CoreAttempt, StartInput } from './api/checkout';
import type { AttemptStore } from './data/attemptStore';
import {
  needsFence,
  reasonFromCore,
  reconcileStep,
  statusFromCore,
  type AttemptReason,
  type AttemptStatus,
  type Lookup,
  type Phase,
  type Pointer,
} from './domain/checkoutRules';

export interface CheckoutState {
  phase: Phase;
  /** Core's attempt (its quote, and its orders once committed), held in memory only. */
  attempt: CoreAttempt | null;
  /** `closed`: how Core ended the attempt. */
  ended: { status: AttemptStatus; reason: AttemptReason | null } | null;
  /**
   * `committed` found by a fence or a conflict, or left over from an earlier run, not by this
   * confirm: "your earlier order went through".
   */
  earlierOrder: boolean;
  /** The last request was refused (the bag is empty, the address is not served, ...). */
  failure: AppError | null;
  /** What the quote was last asked for (in memory): a quote is not asked for twice in a row. */
  requested: StartInput | null;
  /**
   * What the caller asked from, as `start` was given it: the review keeps the saved address as it
   * was then, so an edit since asks again. Kept and forgotten with `requested`; never sent to Core.
   */
  requestedFrom: string | null;
  /** How the review before this one ended, when Core ended it: the new review says why. */
  previousEnd: { status: AttemptStatus; reason: AttemptReason | null } | null;
  /**
   * Place order was sent and its outcome is not known yet (confirming, or reconciling after a
   * confirm, or stopping it): "Finishing your order…" with Stop this order (rule 4).
   */
  orderSent: boolean;
}

export interface CheckoutEngineDeps {
  store: AttemptStore;
  core: CheckoutCore;
  newKey(): string;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** Injected for tests so backoff is deterministic. */
  random?: () => number;
  /** Orders were placed: refresh the orders list and the bag. */
  onCommitted(): void;
  /** The attempt ended without an order: fetch the bag fresh, it may have changed. */
  onClosed(): void;
  log: { info(message: string, data?: Record<string, unknown>): void };
}

export interface CheckoutEngine {
  getState(): CheckoutState;
  subscribe(listener: () => void): () => void;
  /** On opening: an attempt left from before is reconciled with Core. */
  resume(): Promise<void>;
  /** Prices the bag for review (fencing any earlier attempt first). `from` is kept as `requestedFrom`. */
  start(input: StartInput, from?: string | null): Promise<void>;
  /** Place order: confirms the attempt on review. */
  confirm(): Promise<void>;
  /** "Stop this order", or leaving the review: cancels the attempt (the fence). */
  stop(): Promise<void>;
  /** Ask Core now (the app came to the foreground, or the network came back). */
  reconcileNow(): Promise<void>;
  /** The result or the reason was shown: back to idle. */
  acknowledge(): void;
  /**
   * Forgets a refused quote, so the review asks Core again: called each time the review comes
   * into view, since the person may have fixed what Core refused (an address, say).
   */
  dismissFailure(): void;
  dispose(): void;
}

const IDLE: CheckoutState = {
  phase: 'idle',
  attempt: null,
  ended: null,
  earlierOrder: false,
  failure: null,
  requested: null,
  requestedFrom: null,
  previousEnd: null,
  orderSent: false,
};
const RECONCILE_BASE_MS = 1_000;
const RECONCILE_CAP_MS = 30_000;

type Fenced = 'clear' | 'committed' | 'unknown';

export function createCheckoutEngine(deps: CheckoutEngineDeps): CheckoutEngine {
  const listeners = new Set<() => void>();
  let state: CheckoutState = IDLE;
  /** Requests run one after another, in order; `running` counts those queued or in progress. */
  let queue: Promise<void> = Promise.resolve();
  let running = 0;
  let timer: unknown = null;
  let retries = 0;
  let disposed = false;

  function set(next: Partial<CheckoutState>): void {
    if (disposed) return;
    state = { ...state, ...next };
    listeners.forEach((listener) => listener());
  }

  /** After disposal the database may be closed: nothing more is written, and the next sign-in reconciles. */
  function save(pointer: Omit<Pointer, 'updatedAt'>): Pointer {
    const written = { ...pointer, updatedAt: deps.now() };
    if (!disposed) deps.store.write(written);
    return written;
  }

  /** Back to idle; what was asked for and why the last review ended are kept for the screen. */
  function clear(failure: AppError | null = null): void {
    if (disposed) return;
    deps.store.clear();
    set({
      ...IDLE,
      failure,
      requested: state.requested,
      requestedFrom: state.requestedFrom,
      previousEnd: state.previousEnd,
    });
  }

  /**
   * One request at a time, in the order asked. A call made while another runs waits for it, then
   * decides from the state as it is then: a second Place order finds nothing left on review.
   */
  function exclusive(task: () => Promise<void>): Promise<void> {
    running += 1;
    const run = queue.then(task).finally(() => {
      running -= 1;
    });
    queue = run.catch(() => undefined);
    return run;
  }

  function cancelTimer(): void {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  }

  /** Records Core's attempt as the pointer and the state, whatever its status. */
  function apply(pointer: Pointer, attempt: CoreAttempt, earlierOrder = false): void {
    if (disposed) return;
    retries = 0;
    cancelTimer();
    switch (attempt.status) {
      case 'OPEN':
        save({ ...pointer, attemptId: attempt.id, phase: 'open' });
        set({ phase: 'open', attempt, ended: null, earlierOrder: false, failure: null, orderSent: false });
        return;
      case 'COMMITTED':
        save({ ...pointer, attemptId: attempt.id, phase: 'committed' });
        set({ phase: 'committed', attempt, ended: null, earlierOrder, failure: null, orderSent: false });
        deps.onCommitted();
        return;
      default:
        closeWith(pointer, attempt.status, attempt.reason, attempt);
    }
  }

  function closeWith(
    pointer: Pointer,
    status: AttemptStatus,
    reason: AttemptReason | null,
    attempt: CoreAttempt | null,
  ): void {
    if (disposed) return;
    retries = 0;
    cancelTimer();
    save({ ...pointer, phase: 'closed' });
    set({ phase: 'closed', attempt, ended: { status, reason }, earlierOrder: false, failure: null, orderSent: false });
    deps.onClosed();
  }

  /** The outcome is unknown until Core is asked. */
  function unsure(): void {
    const lastSent = deps.store.read()?.phase;
    set({ phase: 'reconciling', failure: null, orderSent: state.orderSent || lastSent === 'confirming' });
  }

  /** No usable answer: ask Core after a backoff delay, never in a tight loop. */
  function askLater(): void {
    unsure();
    scheduleReconcile();
  }

  function scheduleReconcile(): void {
    cancelTimer();
    const delay = fullJitterDelayMs(retries, {
      baseMs: RECONCILE_BASE_MS,
      capMs: RECONCILE_CAP_MS,
      random: deps.random,
    });
    retries += 1;
    deps.log.info('checkout.reconcile_retry', { retries, delay });
    timer = deps.setTimer(() => {
      timer = null;
      void exclusive(reconcile);
    }, delay);
  }

  async function lookup(pointer: Pointer): Promise<{ lookup: Lookup; attempt: CoreAttempt | null }> {
    try {
      const attempt = pointer.attemptId
        ? await deps.core.attempt(pointer.attemptId)
        : await deps.core.attemptByKey(pointer.startKey);
      if (!attempt) return { lookup: { kind: 'not_found' }, attempt: null };
      return { lookup: { kind: 'found', status: attempt.status }, attempt };
    } catch {
      return { lookup: { kind: 'unreachable' }, attempt: null };
    }
  }

  async function reconcile(): Promise<void> {
    const pointer = deps.store.read();
    if (!pointer) {
      set(IDLE);
      return;
    }
    unsure();
    const { lookup: answer, attempt } = await lookup(pointer);
    if (disposed) return;
    const step = reconcileStep(pointer.phase, answer);
    switch (step.kind) {
      case 'retry_later':
        scheduleReconcile();
        return;
      case 'clear':
        clear();
        return;
      case 'resend_confirm':
        await sendConfirm(save({ ...pointer, attemptId: attempt!.id }), attempt);
        return;
      case 'resend_cancel':
        await sendCancel(save({ ...pointer, attemptId: attempt!.id }), attempt, false);
        return;
      case 'review':
      case 'committed':
      case 'closed':
        // Stored as committed before this run (the app was closed on the result, or before it): the
        // order is shown as the earlier one, never as one just placed from the bag as it is now.
        apply(pointer, attempt!, pointer.phase === 'committed');
        return;
    }
  }

  async function sendConfirm(pointer: Pointer, attempt: CoreAttempt | null): Promise<void> {
    const attemptId = pointer.attemptId!;
    const sent = save({ ...pointer, phase: 'confirming' });
    set({ phase: 'confirming', attempt, failure: null, orderSent: true });
    try {
      apply(sent, await deps.core.confirm(attemptId));
    } catch (raw) {
      const error = raw as AppError;
      if (disposed) return;
      if (error.kind === 'core' && error.code === 'attempt_closed') {
        const status = statusFromCore(error.extra.status) ?? 'REJECTED';
        closeWith(sent, status, reasonFromCore(error.extra.reason), attempt);
        return;
      }
      if (error.kind === 'core' && error.code === 'not_found') return clear(error);
      if (error.kind === 'core') {
        // Refused before anything was decided (rate limited, say): the attempt is still open.
        save({ ...sent, phase: 'open' });
        set({ phase: 'open', attempt, failure: error, orderSent: false });
        return;
      }
      askLater();
    }
  }

  /**
   * Cancels the attempt (the fence). `quiet`: the engine's own fence on the way to a new quote;
   * an attempt it ends that way is not shown as "ended", since the person did not end it. An
   * order it turns out to have placed is always shown.
   */
  async function sendCancel(pointer: Pointer, attempt: CoreAttempt | null, quiet: boolean): Promise<Fenced> {
    const attemptId = pointer.attemptId!;
    const sent = save({ ...pointer, phase: 'cancelling' });
    set({ phase: 'cancelling', attempt, failure: null });
    try {
      const answer = await deps.core.cancel(attemptId);
      if (disposed) return 'unknown';
      if (answer.status === 'COMMITTED') {
        apply(sent, answer, true);
        return 'committed';
      }
      if (answer.status === 'OPEN') {
        apply(sent, answer);
        return 'unknown';
      }
      if (quiet) {
        save({ ...sent, phase: 'closed' });
      } else {
        apply(sent, answer);
      }
      return 'clear';
    } catch (raw) {
      const error = raw as AppError;
      if (disposed) return 'unknown';
      if (error.kind === 'core' && error.code === 'not_found') {
        if (quiet) deps.store.clear();
        else clear();
        return 'clear';
      }
      askLater();
      return 'unknown';
    }
  }

  /**
   * Rule 1: makes sure the pointer's attempt can no longer place an order. `clear` when it was
   * cancelled or had already ended, `committed` when it turned out to have placed one (shown),
   * `unknown` when Core could not be reached (reconciling).
   */
  async function fence(pointer: Pointer, quiet: boolean): Promise<Fenced> {
    let known = pointer;
    if (!known.attemptId) {
      const { lookup: answer, attempt } = await lookup(known);
      if (answer.kind === 'unreachable') {
        askLater();
        return 'unknown';
      }
      if (answer.kind === 'not_found') return 'clear';
      known = save({ ...known, attemptId: attempt!.id });
    }
    return sendCancel(known, null, quiet);
  }

  async function startWithNewKey(
    input: StartInput,
    from: string | null,
    conflictsLeft: number,
    previousEnd: CheckoutState['previousEnd'],
  ): Promise<void> {
    const pointer = save({ startKey: deps.newKey(), attemptId: null, phase: 'starting' });
    set({ ...IDLE, phase: 'starting', requested: input, requestedFrom: from, previousEnd });
    let attempt: CoreAttempt;
    try {
      attempt = await deps.core.start(input, pointer.startKey);
    } catch (raw) {
      const error = raw as AppError;
      if (disposed) return;
      if (error.kind === 'core' && error.code === 'idempotency_conflict' && typeof error.extra.attemptId === 'string') {
        // Rule 2: fence the attempt Core named, then start again with a new key.
        const named = save({ ...pointer, attemptId: error.extra.attemptId, phase: 'cancelling' });
        const fenced = await fence(named, true);
        if (fenced === 'clear' && conflictsLeft > 0) await startWithNewKey(input, from, conflictsLeft - 1, previousEnd);
        return;
      }
      // Refused: nothing was stored on Core.
      if (error.kind === 'core') return clear(error);
      askLater();
      return;
    }
    apply(pointer, attempt);
  }

  return {
    getState: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    resume: () =>
      exclusive(async () => {
        if (deps.store.read()) await reconcile();
      }),

    start: (input, from = null) =>
      exclusive(async () => {
        // Read before fencing: a review this person leaves is not "ended by Core".
        const previousEnd = state.phase === 'closed' ? state.ended : null;
        const pointer = deps.store.read();
        if (needsFence(pointer)) {
          const fenced = await fence(pointer!, true);
          if (fenced !== 'clear') return;
        }
        deps.store.clear();
        await startWithNewKey(input, from, 1, previousEnd);
      }),

    confirm: () =>
      exclusive(async () => {
        const pointer = deps.store.read();
        if (state.phase !== 'open' || !pointer?.attemptId) return;
        set({ previousEnd: null });
        await sendConfirm(pointer, state.attempt);
      }),

    stop: () =>
      exclusive(async () => {
        const pointer = deps.store.read();
        if (!pointer) return set(IDLE);
        if (pointer.phase === 'committed' || pointer.phase === 'closed') return;
        cancelTimer();
        const fenced = await fence(pointer, false);
        if (fenced === 'clear' && state.phase !== 'closed') clear();
      }),

    reconcileNow: () =>
      exclusive(async () => {
        if (state.phase !== 'reconciling') return;
        cancelTimer();
        await reconcile();
      }),

    acknowledge() {
      if (running > 0 || (state.phase !== 'committed' && state.phase !== 'closed' && state.phase !== 'idle')) return;
      cancelTimer();
      clear();
    },

    dismissFailure() {
      if (running > 0 || state.phase !== 'idle' || !state.failure) return;
      set({ failure: null, requested: null, requestedFrom: null });
    },

    dispose() {
      disposed = true;
      cancelTimer();
      listeners.clear();
    },
  };
}
