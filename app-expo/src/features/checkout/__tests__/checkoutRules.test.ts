import {
  needsFence,
  reasonFromCore,
  reconcileStep,
  statusFromCore,
  type Lookup,
  type Pointer,
  type ReconcileStep,
  type StoredPhase,
} from '../domain/checkoutRules';

const found = (status: 'OPEN' | 'COMMITTED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED'): Lookup => ({
  kind: 'found',
  status,
});

describe('the reconciliation table (section 11.2), every row', () => {
  it.each<[string, StoredPhase, Lookup, ReconcileStep['kind']]>([
    ['not found: the start never reached Core', 'starting', { kind: 'not_found' }, 'clear'],
    ['not found after a confirm: not this person’s attempt', 'confirming', { kind: 'not_found' }, 'clear'],
    ['open after a confirm: send the confirm again', 'confirming', found('OPEN'), 'resend_confirm'],
    ['open after a start: show the review', 'starting', found('OPEN'), 'review'],
    ['open while on the review: show the review', 'open', found('OPEN'), 'review'],
    ['open after a cancel: send the cancel again', 'cancelling', found('OPEN'), 'resend_cancel'],
    ['committed: show the orders', 'confirming', found('COMMITTED'), 'committed'],
    ['committed even after a cancel was sent', 'cancelling', found('COMMITTED'), 'committed'],
    ['rejected: closed with the reason', 'confirming', found('REJECTED'), 'closed'],
    ['cancelled: closed', 'cancelling', found('CANCELLED'), 'closed'],
    ['expired: closed', 'open', found('EXPIRED'), 'closed'],
    ['no answer: ask again later', 'confirming', { kind: 'unreachable' }, 'retry_later'],
  ])('%s', (_case, last, lookup, step) => {
    expect(reconcileStep(last, lookup).kind).toBe(step);
  });
});

describe('the fence (rule 1)', () => {
  const pointer = (phase: StoredPhase): Pointer => ({ startKey: 'k', attemptId: 'a', phase, updatedAt: 1 });

  it('is needed while an attempt could still place an order, and not once it has ended', () => {
    expect(needsFence(null)).toBe(false);
    for (const phase of ['starting', 'open', 'confirming', 'cancelling'] as const) {
      expect(needsFence(pointer(phase))).toBe(true);
    }
    expect(needsFence(pointer('committed'))).toBe(false);
    expect(needsFence(pointer('closed'))).toBe(false);
  });
});

describe('reading attempt_closed', () => {
  it("reads Core's database spelling as the GraphQL enums, and nothing else", () => {
    expect(statusFromCore('rejected')).toBe('REJECTED');
    expect(reasonFromCore('cart_changed')).toBe('CART_CHANGED');
    expect(statusFromCore('maybe')).toBeNull();
    expect(reasonFromCore(undefined)).toBeNull();
  });
});
