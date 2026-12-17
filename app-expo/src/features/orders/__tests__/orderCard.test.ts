import { cardLine, pieceCount, pillLook } from '../domain/orderCard';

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
