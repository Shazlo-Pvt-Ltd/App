/** The flusher on the real repository and real SQLite, against a scripted Core and a manual clock. */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { AppError } from '../../../../infrastructure/graphql/errors';
import type { Database } from '../../../../infrastructure/storage/userDb';
import { openUserDb } from '../../../../infrastructure/storage/userDb';
import { fakeUserDbPlatform } from '../../../../test/fakeUserDbPlatform';
import { BATCH_SIZE_MAX, FLUSH_IDLE_MS, FLUSH_PENDING_COUNT, newSwipeEvent } from '../domain/queue';
import type { SwipeEvent, SwipeEventResult } from '../domain/queue';
import { createSwipeFlusher, type SwipeFlusher } from '../flusher';
import { createSwipeRepository, type SwipeRepository } from '../repository';

type Answer = (events: readonly SwipeEvent[]) => Promise<readonly SwipeEventResult[]>;

const recordAll: Answer = async (events) => events.map((e) => ({ clientEventId: e.clientEventId, status: 'RECORDED' }));

let dir: string;
let db: Database;
let repo: SwipeRepository;
let now: number;
let timers: { at: number; run: () => void; id: number }[];
let answers: Answer[];
let sent: string[][];
let log: { info: jest.Mock; warn: jest.Mock; error: jest.Mock };
let flusher: SwipeFlusher;
let seq: number;

function build(): SwipeFlusher {
  let batch = 0;
  let timerId = 0;
  return createSwipeFlusher({
    repository: repo,
    send: (events) => {
      sent.push(events.map((e) => e.clientEventId));
      const answer = answers.shift() ?? recordAll;
      return answer(events);
    },
    newBatchId: () => `batch-${(batch += 1)}`,
    now: () => now,
    random: () => 0.5,
    setTimer: (run, delayMs) => {
      timerId += 1;
      timers.push({ at: now + delayMs, run, id: timerId });
      return timerId as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (handle) => {
      timers = timers.filter((timer) => timer.id !== (handle as unknown as number));
    },
    log,
  });
}

/** Moves the clock and runs the timers that came due, then lets their sends finish. */
async function advance(ms: number) {
  now += ms;
  const due = timers.filter((timer) => timer.at <= now);
  timers = timers.filter((timer) => timer.at > now);
  due.forEach((timer) => timer.run());
  // A timer that ran started a round; flush() hands back that round rather than starting one.
  if (due.length > 0) await flusher.flush();
}

function queue(count: number, { announce = true }: { announce?: boolean } = {}) {
  for (let i = 0; i < count; i += 1) {
    seq += 1;
    repo.insert(
      newSwipeEvent({
        clientEventId: `e${seq}`,
        productId: `p${seq}`,
        action: 'LIKE',
        slateId: null,
        position: seq,
        dwellMs: 100,
        now: now + seq,
      }),
    );
    if (announce) flusher.swiped();
  }
}

function states() {
  return Object.fromEntries(
    db
      .getAllSync<{ client_event_id: string; state: string }>('SELECT client_event_id, state FROM swipe_events;')
      .map((row) => [row.client_event_id, row.state]),
  );
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'flusher-'));
  ({ db } = await openUserDb(fakeUserDbPlatform(dir).platform, 'uid-A', 'none', jest.fn()));
  repo = createSwipeRepository(db);
  now = 1_000_000;
  timers = [];
  answers = [];
  sent = [];
  seq = 0;
  log = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  flusher = build();
});

afterEach(() => {
  flusher.stop();
  db.closeSync();
  rmSync(dir, { recursive: true, force: true });
});

describe('swipe flusher', () => {
  it('waits for a few swipes, then sends them as one batch', async () => {
    queue(FLUSH_PENDING_COUNT - 1);
    await Promise.resolve();
    expect(sent).toEqual([]);
    queue(1);
    await flusher.flush();
    expect(sent).toEqual([['e1', 'e2', 'e3', 'e4', 'e5']]);
    expect(Object.values(states())).toEqual(Array(5).fill('recorded'));
  });

  it('sends a lone swipe after the idle time', async () => {
    queue(1);
    await advance(FLUSH_IDLE_MS - 1);
    expect(sent).toEqual([]);
    await advance(1);
    expect(sent).toEqual([['e1']]);
  });

  it("splits a long queue into batches of Core's size, oldest first", async () => {
    queue(BATCH_SIZE_MAX + 2, { announce: false });
    await flusher.flush();
    expect(sent.map((batch) => batch.length)).toEqual([BATCH_SIZE_MAX, 2]);
    expect(sent[0]?.[0]).toBe('e1');
  });

  it('keeps every swipe of a failed send and sends it again after the backoff', async () => {
    answers.push(() => Promise.reject(new AppError({ kind: 'network', code: 'network', message: 'offline' })));
    queue(2);
    await flusher.flush();
    expect(states()).toEqual({ e1: 'retryable', e2: 'retryable' });
    // Full jitter with random 0.5 and the first failure: half of the 1 s base.
    await advance(499);
    expect(sent).toHaveLength(1);
    await advance(1);
    expect(sent).toEqual([
      ['e1', 'e2'],
      ['e1', 'e2'],
    ]);
    expect(states()).toEqual({ e1: 'recorded', e2: 'recorded' });
  });

  it("waits for Core's retry_after when it is rate limited", async () => {
    answers.push(() =>
      Promise.reject(
        new AppError({ kind: 'core', code: 'rate_limited', message: 'slow down', extra: { retry_after: 30 } }),
      ),
    );
    queue(1);
    await flusher.flush();
    await advance(29_999);
    expect(sent).toHaveLength(1);
    await advance(30_000 * 0.1 + 1);
    expect(sent).toHaveLength(2);
  });

  it('settles a SKIPPED swipe as skipped, never as recorded', async () => {
    answers.push(async (events) => [
      { clientEventId: events[0]!.clientEventId, status: 'RECORDED' },
      { clientEventId: events[1]!.clientEventId, status: 'SKIPPED' },
    ]);
    queue(2);
    await flusher.flush();
    expect(states()).toEqual({ e1: 'recorded', e2: 'skipped' });
    expect(log.info).toHaveBeenCalledWith('swipe.skipped', { action: 'LIKE', count: 1 });
  });

  it('dead-letters an INVALID swipe and reports it as an error', async () => {
    answers.push(async (events) => [
      { clientEventId: events[0]!.clientEventId, status: 'INVALID', code: 'validation_error', field: 'dwellMs' },
    ]);
    queue(1);
    await flusher.flush();
    expect(states()).toEqual({ e1: 'rejected' });
    expect(log.error).toHaveBeenCalledWith('swipe.rejected', {
      action: 'LIKE',
      code: 'validation_error',
      field: 'dwellMs',
    });
  });

  it('keeps a swipe Core gave no result for, and sends it again', async () => {
    answers.push(async (events) => [{ clientEventId: events[0]!.clientEventId, status: 'RECORDED' }]);
    queue(2);
    await flusher.flush();
    expect(states()).toEqual({ e1: 'recorded', e2: 'retryable' });
    expect(log.warn).toHaveBeenCalledWith('swipe.no_result', { action: 'LIKE', count: 1 });
    await advance(500);
    expect(sent[1]).toEqual(['e2']);
    expect(states().e2).toBe('recorded');
  });

  it('counts a DUPLICATE as recorded, with its own counter', async () => {
    answers.push(async (events) => [{ clientEventId: events[0]!.clientEventId, status: 'DUPLICATE' }]);
    queue(1);
    await flusher.flush();
    expect(states()).toEqual({ e1: 'recorded' });
    expect(log.info).toHaveBeenCalledWith('swipe.duplicate', { action: 'LIKE', count: 1 });
  });

  it('sends one batch at a time', async () => {
    let release: (() => void) | undefined;
    answers.push(
      (events) =>
        new Promise((resolve) => {
          release = () => resolve(events.map((e) => ({ clientEventId: e.clientEventId, status: 'RECORDED' })));
        }),
    );
    queue(FLUSH_PENDING_COUNT);
    const first = flusher.flush();
    const second = flusher.flush();
    expect(second).toBe(first);
    await Promise.resolve();
    release?.();
    await first;
    expect(sent).toHaveLength(1);
  });

  it('ignores an answer that arrives after stop, leaving the swipes for the next open', async () => {
    let release: (() => void) | undefined;
    answers.push(
      (events) =>
        new Promise((resolve) => {
          release = () => resolve(events.map((e) => ({ clientEventId: e.clientEventId, status: 'RECORDED' })));
        }),
    );
    queue(FLUSH_PENDING_COUNT);
    const running = flusher.flush();
    await Promise.resolve();
    flusher.stop();
    release?.();
    await running;
    expect(Object.values(states())).toEqual(Array(FLUSH_PENDING_COUNT).fill('in_flight'));
    expect(timers).toEqual([]);

    flusher = build();
    await flusher.start();
    expect(sent).toHaveLength(2);
    expect(Object.values(states())).toEqual(Array(FLUSH_PENDING_COUNT).fill('recorded'));
  });
});
