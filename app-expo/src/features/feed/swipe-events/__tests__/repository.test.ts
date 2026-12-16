/** The queue on real SQLite with the real migrations (see `fakeUserDbPlatform`). */
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import type { Database } from '../../../../infrastructure/storage/userDb';
import { openUserDb } from '../../../../infrastructure/storage/userDb';
import { fakeUserDbPlatform } from '../../../../test/fakeUserDbPlatform';
import { BATCH_SIZE_MAX, DEAD_LETTER_MAX, FINAL_RETENTION_MS, newSwipeEvent } from '../domain/queue';
import type { SwipeAction } from '../domain/queue';
import { createSwipeRepository, type SwipeRepository } from '../repository';

let dir: string;
let db: Database;
let repo: SwipeRepository;
let seq = 0;

function swipe(productId = `p${seq}`, action: SwipeAction = 'LIKE', now = 1000) {
  seq += 1;
  return newSwipeEvent({
    clientEventId: `e${seq}`,
    productId,
    action,
    slateId: 'slate',
    position: seq,
    dwellMs: 900,
    now: now + seq,
  });
}

function stateOf(id: string) {
  return db.getFirstSync<{ state: string; slate_id: string | null; dwell_ms: number | null }>(
    'SELECT state, slate_id, dwell_ms FROM swipe_events WHERE client_event_id = ?;',
    id,
  );
}

beforeEach(async () => {
  seq = 0;
  dir = mkdtempSync(join(tmpdir(), 'swipes-'));
  ({ db } = await openUserDb(fakeUserDbPlatform(dir).platform, 'uid-A', 'none', jest.fn()));
  repo = createSwipeRepository(db);
});

afterEach(() => {
  db.closeSync();
  rmSync(dir, { recursive: true, force: true });
});

describe('swipe repository', () => {
  it('stores a swipe as pending and counts it as open', () => {
    const event = swipe();
    expect(repo.insert(event)).toBe('queued');
    expect(stateOf(event.clientEventId)?.state).toBe('pending');
    expect(repo.openCount()).toBe(1);
    expect(repo.pendingCount()).toBe(1);
  });

  it("takes the oldest swipes first, at most Core's batch size, and marks them in flight", () => {
    for (let i = 0; i < BATCH_SIZE_MAX + 5; i += 1) repo.insert(swipe());
    const batch = repo.takeBatch('b1', 5000);
    expect(batch).toHaveLength(BATCH_SIZE_MAX);
    expect(batch[0]?.clientEventId).toBe('e1');
    expect(stateOf('e1')?.state).toBe('in_flight');
    expect(repo.pendingCount()).toBe(5);
    expect(repo.takeBatch('b2', 5000)).toHaveLength(5);
  });

  it('settles each swipe by its own outcome and clears what a decided swipe no longer needs', () => {
    const [a, b, c, d] = [swipe(), swipe(), swipe(), swipe()];
    [a, b, c, d].forEach((event) => repo.insert(event));
    repo.takeBatch('b1', 5000);
    repo.settle(
      'b1',
      [
        { clientEventId: a.clientEventId, state: 'recorded', duplicate: false },
        { clientEventId: b.clientEventId, state: 'skipped' },
        { clientEventId: c.clientEventId, state: 'rejected', code: 'validation_error', field: 'position' },
        { clientEventId: d.clientEventId, state: 'retryable' },
      ],
      6000,
      9000,
    );
    expect(stateOf(a.clientEventId)).toEqual({ state: 'recorded', slate_id: null, dwell_ms: null });
    expect(stateOf(b.clientEventId)?.state).toBe('skipped');
    expect(stateOf(c.clientEventId)?.state).toBe('rejected');
    expect(stateOf(d.clientEventId)?.state).toBe('retryable');
    expect(repo.openCount()).toBe(1);
    expect(repo.nextRetryAt()).toBe(9000);
  });

  it('does not send a retryable swipe before it is due', () => {
    const event = swipe();
    repo.insert(event);
    repo.takeBatch('b1', 5000);
    repo.failBatch('b1', 8000);
    expect(repo.takeBatch('b2', 7999)).toHaveLength(0);
    expect(repo.takeBatch('b3', 8000).map((e) => e.clientEventId)).toEqual([event.clientEventId]);
  });

  it('ignores an outcome for a swipe that is no longer in that batch', () => {
    const event = swipe();
    repo.insert(event);
    repo.takeBatch('old', 5000);
    repo.failBatch('old', 5000);
    repo.takeBatch('new', 5000);
    repo.settle('old', [{ clientEventId: event.clientEventId, state: 'skipped' }], 6000, 6000);
    expect(stateOf(event.clientEventId)?.state).toBe('in_flight');
  });

  it('makes swipes cut off mid-send retryable when the database is opened again', () => {
    repo.insert(swipe());
    repo.insert(swipe());
    repo.takeBatch('b1', 5000);
    expect(repo.recoverInFlight()).toBe(2);
    expect(repo.takeBatch('b2', 5000)).toHaveLength(2);
  });

  it('refuses a new swipe at the hard limit, counting open swipes only', () => {
    const limit = 3;
    const small = createSwipeRepositoryWithLimit(limit);
    for (let i = 0; i < limit; i += 1) expect(small.insert(swipe())).toBe('queued');
    expect(small.insert(swipe())).toBe('full');
    small.takeBatch('b1', 5000);
    small.settle(
      'b1',
      ['e1', 'e2', 'e3'].map((id) => ({ clientEventId: id, state: 'recorded' as const, duplicate: false })),
      6000,
      6000,
    );
    expect(small.insert(swipe())).toBe('queued');
  });

  it('lists the products whose swipes are unanswered, or answered since the cards were asked for', () => {
    repo.insert(swipe('p-open'));
    const decided = swipe('p-decided');
    repo.insert(decided);
    repo.takeBatch('b1', 5000);
    repo.settle('b1', [{ clientEventId: decided.clientEventId, state: 'skipped' }], 6000, 6000);
    // Answered after cards were asked for at 6000: Core may have picked it before knowing.
    expect(repo.swipedProductIds(6000)).toEqual(new Set(['p-open', 'p-decided']));
    // Answered before they were asked for: Core already leaves it out, or shows it again on purpose.
    expect(repo.swipedProductIds(6001)).toEqual(new Set(['p-open']));
  });

  it('counts likes still saving, and likes Core did not keep since a given time, for the Liked tab', () => {
    const [recorded, skipped, refused, retrying, pass] = [
      swipe('p1'),
      swipe('p2'),
      swipe('p3'),
      swipe('p4'),
      swipe('p5', 'DISLIKE'),
    ];
    const waiting = swipe('p6');
    [recorded, skipped, refused, retrying, pass, waiting].forEach((event) => repo.insert(event));
    expect(repo.likeProgress(0)).toEqual({ saving: 5, notKept: 0 });
    repo.takeBatch('b1', 5000);
    repo.settle(
      'b1',
      [
        { clientEventId: recorded.clientEventId, state: 'recorded', duplicate: false },
        { clientEventId: skipped.clientEventId, state: 'skipped' },
        { clientEventId: refused.clientEventId, state: 'rejected', code: 'validation_error', field: 'position' },
        { clientEventId: retrying.clientEventId, state: 'retryable' },
        { clientEventId: pass.clientEventId, state: 'skipped' },
      ],
      6000,
      9000,
    );
    // The waiting like and the retrying one are still saving; the pass is not a like.
    expect(repo.likeProgress(6000)).toEqual({ saving: 2, notKept: 2 });
    expect(repo.likeProgress(6001)).toEqual({ saving: 2, notKept: 0 });
  });

  it('purges decided swipes after 24 hours but never an open one', () => {
    const [kept, old] = [swipe(), swipe()];
    repo.insert(kept);
    repo.insert(old);
    repo.takeBatch('b1', 5000);
    repo.settle('b1', [{ clientEventId: old.clientEventId, state: 'recorded', duplicate: false }], 6000, 6000);
    repo.purge(6000 + FINAL_RETENTION_MS + 1);
    expect(stateOf(old.clientEventId)).toBeNull();
    expect(stateOf(kept.clientEventId)?.state).toBe('in_flight');
  });

  it('prunes only the oldest refused swipes beyond the dead-letter limit, and says how many', () => {
    const total = DEAD_LETTER_MAX + 3;
    for (let i = 0; i < total; i += 1) repo.insert(swipe());
    const batches = Math.ceil(total / BATCH_SIZE_MAX);
    for (let b = 0; b < batches; b += 1) {
      const batch = repo.takeBatch(`b${b}`, 5000);
      repo.settle(
        `b${b}`,
        batch.map((event) => ({
          clientEventId: event.clientEventId,
          state: 'rejected' as const,
          code: 'x',
          field: null,
        })),
        6000 + seq + b,
        6000,
      );
    }
    expect(repo.purge(7000).prunedRejected).toBe(3);
    const left = db.getFirstSync<{ n: number }>("SELECT count(*) AS n FROM swipe_events WHERE state = 'rejected';");
    expect(left?.n).toBe(DEAD_LETTER_MAX);
  });
});

/** The same repository with a small hard limit, so the limit itself is exercised. */
function createSwipeRepositoryWithLimit(limit: number): SwipeRepository {
  let made: SwipeRepository | undefined;
  jest.isolateModules(() => {
    jest.doMock('../domain/queue', () => ({ ...jest.requireActual('../domain/queue'), HARD_LIMIT_OPEN: limit }));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    made = (require('../repository') as typeof import('../repository')).createSwipeRepository(db);
  });
  jest.dontMock('../domain/queue');
  if (!made) throw new Error('repository not created');
  return made;
}
