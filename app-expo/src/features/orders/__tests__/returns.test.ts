import {
  canReturn,
  refusalOf,
  refusals,
  returnAlreadyOpen,
  RETURN_REASONS,
  returnInfo,
  returnsOpenUntil,
  type ReturnablePiece,
} from '../domain/returns';

describe('returns', () => {
  it('offers four reasons, keyed by the enum Core is asked for and sent as fixed English', () => {
    expect(RETURN_REASONS.map((reason) => reason.key)).toEqual([
      'DOES_NOT_FIT',
      'NOT_AS_PICTURED',
      'DAMAGED',
      'CHANGED_MIND',
    ]);
    expect(RETURN_REASONS.map((reason) => reason.value)).toEqual([
      'It does not fit',
      'Not as pictured',
      'Damaged or faulty',
      'Changed my mind',
    ]);
  });

  it('lets only a delivered order be returned', () => {
    expect(canReturn('DELIVERED')).toBe(true);
    for (const status of [
      'PLACED',
      'CONFIRMED',
      'SHIPPED',
      'CANCELLED',
      'RETURN_REQUESTED',
      'RETURNED',
      'REFUNDED',
    ] as const) {
      expect(canReturn(status)).toBe(false);
    }
  });

  it("reads the refused pieces from return_not_allowed's extra.items, leaving out values it does not know", () => {
    expect(refusals({ items: { i1: 'not_returnable', i2: 'window_closed', i3: 'lost_in_the_post', i4: 7 } })).toEqual({
      i1: 'not_returnable',
      i2: 'window_closed',
    });
    expect(refusals({})).toEqual({});
    expect(refusals({ items: null })).toEqual({});
    expect(refusals({ items: ['i1'] })).toEqual({});
    expect(refusals({ items: 'i1' })).toEqual({});
  });

  it("reads an open return from invalid_transition's extra.from, as Core stores it or as GraphQL spells it", () => {
    expect(returnAlreadyOpen({ from: 'return_requested', to: 'return_requested' })).toBe(true);
    expect(returnAlreadyOpen({ from: 'RETURN_REQUESTED' })).toBe(true);
    for (const from of ['returned', 'refunded', 'shipped', 'delivered', '', null, 7]) {
      expect(returnAlreadyOpen({ from, to: 'return_requested' })).toBe(false);
    }
    expect(returnAlreadyOpen({})).toBe(false);
  });

  it("is silent about a piece's return while Core does not send the fields", () => {
    expect(returnInfo({ id: 'i1' })).toBeNull();
    expect(returnInfo({ id: 'i1', returnable: null, returnableUntil: null })).toBeNull();
    expect(returnsOpenUntil([{ id: 'i1' }, { id: 'i2' }])).toBeNull();
    expect(returnsOpenUntil([])).toBeNull();
  });

  it("reads a piece's return once Core sends the fields", () => {
    expect(returnInfo({ id: 'i1', returnable: false, returnableUntil: null })).toEqual({ returnable: false });
    expect(returnInfo({ id: 'i1', returnable: true, returnableUntil: '2026-11-21T18:30:00Z' })).toEqual({
      returnable: true,
      until: '2026-11-21T18:30:00Z',
    });
    expect(returnInfo({ id: 'i1', returnable: true })).toEqual({ returnable: true, until: null });
  });

  it('promises the earliest date among the pieces that can go back, never the latest', () => {
    const items: ReturnablePiece[] = [
      { id: 'i1', returnable: true, returnableUntil: '2026-11-28T18:30:00Z' },
      { id: 'i2', returnable: true, returnableUntil: '2026-11-21T18:30:00Z' },
      // Not returnable: its date (if Core ever sent one) does not count.
      { id: 'i3', returnable: false, returnableUntil: '2026-11-10T18:30:00Z' },
      { id: 'i4', returnable: true, returnableUntil: null },
      { id: 'i5', returnable: true, returnableUntil: 'not a date' },
    ];
    expect(returnsOpenUntil(items)).toBe('2026-11-21T18:30:00Z');
  });

  it('says why a piece cannot be ticked: Core refused it, it is not returnable, or its window ended', () => {
    const now = new Date('2026-11-25T10:00:00Z');
    const refused = { i1: 'window_closed' as const };
    expect(refusalOf({ id: 'i1' }, refused, now)).toBe('window_closed');
    expect(refusalOf({ id: 'i2' }, refused, now)).toBeNull();
    expect(refusalOf({ id: 'i3', returnable: false }, {}, now)).toBe('not_returnable');
    expect(refusalOf({ id: 'i4', returnable: true, returnableUntil: '2026-11-21T18:30:00Z' }, {}, now)).toBe(
      'window_closed',
    );
    expect(refusalOf({ id: 'i5', returnable: true, returnableUntil: '2026-11-28T18:30:00Z' }, {}, now)).toBeNull();
    // A key the object inherits is not a refusal.
    expect(refusalOf({ id: 'constructor' }, {}, now)).toBeNull();
  });
});
