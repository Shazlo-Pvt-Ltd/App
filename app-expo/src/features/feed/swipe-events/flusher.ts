/**
 * Sends one identity's queued swipes to Core (architecture section 12).
 *
 * - One batch at a time, oldest first, at most Core's batch size.
 * - Sent after FLUSH_PENDING_COUNT swipes or FLUSH_IDLE_MS without a swipe; the lifecycle also
 *   calls `flush` when the app goes to the background, the network comes back and at sign-out.
 * - A swipe is settled only by its own result. A failed send, or a swipe Core gave no result for,
 *   is sent again after a full-jitter backoff (or Core's retry_after). Nothing is ever dropped.
 * - After `stop`, a late answer is ignored: those swipes are still `in_flight`, and the next open
 *   of this database makes them `retryable`. Sending one again is safe, because Core answers
 *   DUPLICATE for a clientEventId it already has.
 */
import { BACKOFF_BASE_MS, BACKOFF_CAP_MS, FLUSH_IDLE_MS, FLUSH_PENDING_COUNT, outcomesFor } from './domain/queue';
import type { Outcome, SwipeEvent, SwipeEventResult } from './domain/queue';
import type { SwipeRepository } from './repository';
import { AppError } from '../../../infrastructure/graphql/errors';
import { fullJitterDelayMs, retryAfterDelayMs } from '../../../lib/backoff';

type TimerHandle = ReturnType<typeof setTimeout>;

export interface FlusherDeps {
  repository: SwipeRepository;
  /** Core's swipeEventsRecord with this identity's token. */
  send(events: readonly SwipeEvent[]): Promise<readonly SwipeEventResult[]>;
  newBatchId(): string;
  now(): number;
  random?: () => number;
  setTimer(run: () => void, delayMs: number): TimerHandle;
  clearTimer(handle: TimerHandle): void;
  /** After each round, so the deck can see the queue has shrunk (capacity). */
  onDrained?: () => void;
  log: {
    info(message: string, data?: Record<string, unknown>): void;
    warn(message: string, data?: Record<string, unknown>): void;
    error(message: string, data?: Record<string, unknown>): void;
  };
}

export interface SwipeFlusher {
  /** Recovers swipes cut off mid-send, drops old decided ones, then sends what waits. */
  start(): Promise<void>;
  /** A swipe was just queued. */
  swiped(): void;
  /** Sends everything that is due now. Resolves when this round is over. */
  flush(): Promise<void>;
  /** Stops all timers and ignores any answer still on its way. */
  stop(): void;
}

export function createSwipeFlusher(deps: FlusherDeps): SwipeFlusher {
  const { repository, log } = deps;
  const random = deps.random ?? Math.random;
  let stopped = false;
  let running: Promise<void> | null = null;
  let idleTimer: TimerHandle | null = null;
  let retryTimer: TimerHandle | null = null;
  /** Failed rounds in a row: the backoff grows with it and resets on a full answer. */
  let failures = 0;

  function clear(timer: TimerHandle | null): null {
    if (timer !== null) deps.clearTimer(timer);
    return null;
  }

  function backoffMs(error?: unknown): number {
    const hint = error instanceof AppError ? error.retryAfterMs : undefined;
    if (hint !== undefined) return retryAfterDelayMs(hint, BACKOFF_CAP_MS, random);
    return fullJitterDelayMs(failures - 1, { baseMs: BACKOFF_BASE_MS, capMs: BACKOFF_CAP_MS, random });
  }

  function report(batch: readonly SwipeEvent[], outcomes: readonly Outcome[]): void {
    const actionOf = new Map(batch.map((event) => [event.clientEventId, event.action]));
    const counts = new Map<string, number>();
    for (const outcome of outcomes) {
      const action = actionOf.get(outcome.clientEventId);
      if (outcome.state === 'rejected') {
        log.error('swipe.rejected', { action, code: outcome.code, field: outcome.field });
        continue;
      }
      const name =
        outcome.state === 'recorded'
          ? outcome.duplicate
            ? 'swipe.duplicate'
            : 'swipe.recorded'
          : `swipe.${outcome.state}`;
      const key = `${name}|${action ?? ''}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, count] of counts) {
      const [name, action] = key.split('|');
      if (name === 'swipe.retryable') {
        log.warn('swipe.no_result', { action, count });
      } else {
        log.info(name ?? 'swipe', { action, count });
      }
    }
  }

  /** One batch. Answers whether another batch may follow straight away. */
  async function sendOneBatch(): Promise<boolean> {
    const batchId = deps.newBatchId();
    const batch = repository.takeBatch(batchId, deps.now());
    if (batch.length === 0) return false;
    let results: readonly SwipeEventResult[];
    try {
      results = await deps.send(batch);
    } catch (error) {
      if (stopped) return false;
      failures += 1;
      repository.failBatch(batchId, deps.now() + backoffMs(error));
      log.warn('swipe.send_failed', {
        count: batch.length,
        code: error instanceof AppError ? error.code : 'unknown',
      });
      return false;
    }
    if (stopped) return false;
    const outcomes = outcomesFor(
      batch.map((event) => event.clientEventId),
      results,
    );
    const complete = outcomes.every((outcome) => outcome.state !== 'retryable');
    failures = complete ? 0 : failures + 1;
    repository.settle(batchId, outcomes, deps.now(), complete ? deps.now() : deps.now() + backoffMs());
    report(batch, outcomes);
    // An incomplete answer is a protocol error; waiting before the next batch keeps it from looping.
    return complete;
  }

  function scheduleRetry(): void {
    retryTimer = clear(retryTimer);
    if (stopped) return;
    const at = repository.nextRetryAt();
    if (at === null) return;
    retryTimer = deps.setTimer(
      () => {
        retryTimer = null;
        void flush();
      },
      Math.max(0, at - deps.now()),
    );
  }

  async function drain(): Promise<void> {
    while (!stopped && (await sendOneBatch()));
    scheduleRetry();
    if (!stopped) deps.onDrained?.();
  }

  function flush(): Promise<void> {
    if (stopped) return Promise.resolve();
    running ??= drain().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    async start() {
      const recovered = repository.recoverInFlight();
      if (recovered > 0) log.info('swipe.recovered', { count: recovered });
      const { prunedRejected } = repository.purge(deps.now());
      if (prunedRejected > 0) log.error('swipe.dead_letter_pruned', { count: prunedRejected });
      await flush();
    },

    swiped() {
      if (stopped) return;
      // The idle timer is armed every time: a round already finishing may not pick this swipe up.
      idleTimer = clear(idleTimer);
      idleTimer = deps.setTimer(() => {
        idleTimer = null;
        void flush();
      }, FLUSH_IDLE_MS);
      if (repository.pendingCount() >= FLUSH_PENDING_COUNT) void flush();
    },

    flush,

    stop() {
      stopped = true;
      idleTimer = clear(idleTimer);
      retryTimer = clear(retryTimer);
    },
  };
}
