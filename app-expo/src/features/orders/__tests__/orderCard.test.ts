import { cancellable, cardLine, lastDone, payment, pieceCount, pillLook, timeline } from '../domain/orderCard';

const placedAt = '2026-11-01T10:00:00Z';

describe('an order card', () => {
  it('colours each status as the design does', () => {
    expect(pillLook('PLACED')).toBe('waiting');
    expect(pillLook('CONFIRMED')).toBe('waiting');
    expect(pillLook('SHIPPED')).toBe('onTheWay');
    expect(pillLook('DELIVERED')).toBe('delivered');
    expect(pillLook('RETURN_REQUESTED')).toBe('returned');
    expect(pillLook('REFUNDED')).toBe('returned');
    expect(pillLook('CANCELLED')).toBe('cancelled');
  });

  it('counts pieces, not lines', () => {
    expect(pieceCount([{ quantity: 2 }, { quantity: 1 }])).toBe(3);
    expect(pieceCount([])).toBe(0);
  });

  it('dates the line by placing, or by the return, as fits the status', () => {
    const history = [
      { status: 'PLACED' as const, at: placedAt },
      { status: 'RETURN_REQUESTED' as const, at: '2026-11-03T10:00:00Z' },
      { status: 'RETURNED' as const, at: '2026-11-04T10:00:00Z' },
      { status: 'REFUNDED' as const, at: '2026-11-06T10:00:00Z' },
    ];
    expect(cardLine({ status: 'SHIPPED', placedAt, history })).toEqual({ key: 'paid', at: placedAt });
    expect(cardLine({ status: 'CANCELLED', placedAt, history })).toEqual({ key: 'cancelled', at: placedAt });
    expect(cardLine({ status: 'RETURN_REQUESTED', placedAt, history })).toEqual({
      key: 'returnRequested',
      at: '2026-11-03T10:00:00Z',
    });
    expect(cardLine({ status: 'RETURNED', placedAt, history })).toEqual({
      key: 'returned',
      at: '2026-11-04T10:00:00Z',
    });
    expect(cardLine({ status: 'REFUNDED', placedAt, history })).toEqual({
      key: 'refunded',
      at: '2026-11-04T10:00:00Z',
    });
    // A history without the step falls back to when it was placed.
    expect(cardLine({ status: 'RETURNED', placedAt, history: [] })).toEqual({ key: 'returned', at: placedAt });
  });
});

describe('order details', () => {
  it('may be cancelled only before the shop sends it', () => {
    expect(cancellable('PLACED')).toBe(true);
    expect(cancellable('CONFIRMED')).toBe(true);
    expect(cancellable('SHIPPED')).toBe(false);
    expect(cancellable('DELIVERED')).toBe(false);
    expect(cancellable('CANCELLED')).toBe(false);
  });

  it('is due until delivered, paid after, and nothing when cancelled', () => {
    expect(payment('PLACED')).toBe('due');
    expect(payment('SHIPPED')).toBe('due');
    expect(payment('DELIVERED')).toBe('paid');
    expect(payment('REFUNDED')).toBe('paid');
    expect(payment('CANCELLED')).toBe('none');
  });

  it('shows every step to Delivered while on its way, and only the steps taken once it ended', () => {
    const placed = { status: 'PLACED' as const, at: placedAt };
    const confirmed = { status: 'CONFIRMED' as const, at: '2026-11-01T12:00:00Z' };
    expect(timeline('CONFIRMED', [placed, confirmed])).toEqual([
      { status: 'PLACED', at: placedAt },
      { status: 'CONFIRMED', at: '2026-11-01T12:00:00Z' },
      { status: 'SHIPPED', at: null },
      { status: 'DELIVERED', at: null },
    ]);
    const cancelled = { status: 'CANCELLED' as const, at: '2026-11-02T09:00:00Z' };
    expect(timeline('CANCELLED', [placed, cancelled])).toEqual([
      { status: 'PLACED', at: placedAt },
      { status: 'CANCELLED', at: '2026-11-02T09:00:00Z' },
    ]);
  });

  it("ends the timeline's line at the last step done", () => {
    expect(lastDone([{ at: placedAt }, { at: placedAt }, { at: null }, { at: null }])).toBe(1);
    expect(lastDone([{ at: placedAt }, { at: null }, { at: placedAt }, { at: null }])).toBe(2);
    expect(lastDone([{ at: placedAt }])).toBe(0);
    expect(lastDone([{ at: null }])).toBe(-1);
    expect(lastDone([])).toBe(-1);
  });
});
