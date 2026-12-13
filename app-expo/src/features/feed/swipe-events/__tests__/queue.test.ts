import {
  HARD_LIMIT_OPEN,
  MAX_DWELL_MS,
  MAX_POSITION,
  SOFT_LIMIT_OPEN,
  SOFT_LIMIT_RESUME_OPEN,
  capacityFor,
  newSwipeEvent,
  outcomesFor,
} from '../domain/queue';

describe('newSwipeEvent', () => {
  const base = { clientEventId: 'e1', productId: 'p1', action: 'LIKE' as const, slateId: 's1', now: 1000 };

  it("clamps position and dwell into Core's bounds instead of letting Core refuse the swipe", () => {
    const event = newSwipeEvent({ ...base, position: 5000, dwellMs: 99_999_999 });
    expect(event.position).toBe(MAX_POSITION);
    expect(event.dwellMs).toBe(MAX_DWELL_MS);
    expect(newSwipeEvent({ ...base, position: -3, dwellMs: -1 })).toMatchObject({ position: 0, dwellMs: 0 });
  });

  it('rounds to whole numbers and sends nothing for a missing or non-finite value', () => {
    expect(newSwipeEvent({ ...base, position: 2.6, dwellMs: 1500.4 })).toMatchObject({ position: 3, dwellMs: 1500 });
    expect(newSwipeEvent({ ...base, position: null, dwellMs: Number.NaN })).toMatchObject({
      position: null,
      dwellMs: null,
    });
  });
});

describe('outcomesFor', () => {
  it('maps every status Core gives to its own state', () => {
    const outcomes = outcomesFor(
      ['a', 'b', 'c', 'd'],
      [
        { clientEventId: 'a', status: 'RECORDED' },
        { clientEventId: 'b', status: 'DUPLICATE' },
        { clientEventId: 'c', status: 'SKIPPED' },
        { clientEventId: 'd', status: 'INVALID', code: 'validation_error', field: 'dwellMs' },
      ],
    );
    expect(outcomes).toEqual([
      { clientEventId: 'a', state: 'recorded', duplicate: false },
      { clientEventId: 'b', state: 'recorded', duplicate: true },
      { clientEventId: 'c', state: 'skipped' },
      { clientEventId: 'd', state: 'rejected', code: 'validation_error', field: 'dwellMs' },
    ]);
  });

  it('keeps a swipe queued when its result is missing or its status is unknown', () => {
    const outcomes = outcomesFor(['a', 'b'], [{ clientEventId: 'b', status: 'SOMETHING_NEW' }]);
    expect(outcomes).toEqual([
      { clientEventId: 'a', state: 'retryable' },
      { clientEventId: 'b', state: 'retryable' },
    ]);
  });

  it('pairs results by clientEventId, so a reordered or foreign result settles nothing wrongly', () => {
    const outcomes = outcomesFor(
      ['a', 'b'],
      [
        { clientEventId: 'b', status: 'SKIPPED' },
        { clientEventId: 'x', status: 'RECORDED' },
        { clientEventId: 'a', status: 'RECORDED' },
      ],
    );
    expect(outcomes.map((outcome) => outcome.state)).toEqual(['recorded', 'skipped']);
  });
});

describe('capacityFor', () => {
  it('pauses refills at the soft limit and resumes only below the lower threshold', () => {
    expect(capacityFor(SOFT_LIMIT_OPEN - 1, 'ok')).toBe('ok');
    expect(capacityFor(SOFT_LIMIT_OPEN, 'ok')).toBe('paused');
    expect(capacityFor(SOFT_LIMIT_RESUME_OPEN, 'paused')).toBe('paused');
    expect(capacityFor(SOFT_LIMIT_RESUME_OPEN - 1, 'paused')).toBe('ok');
  });

  it('refuses new swipes at the hard limit', () => {
    expect(capacityFor(HARD_LIMIT_OPEN, 'paused')).toBe('full');
    expect(capacityFor(HARD_LIMIT_OPEN - 1, 'full')).toBe('paused');
  });
});
