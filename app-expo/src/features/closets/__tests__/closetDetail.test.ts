import {
  addable,
  addableNow,
  canEdit,
  leaveOutInBag,
  myRole,
  peopleLine,
  pieceCardSize,
  selectionLink,
  splitForBag,
  tilePhotoHeight,
} from '../domain/closetDetail';

const me = { id: 'me', firstName: 'Riya', role: 'OWNER' as const };
const priya = { id: 'p', firstName: 'Priya', role: 'EDITOR' as const };
const neha = { id: 'n', firstName: 'Neha', role: 'VIEWER' as const };
const aarav = { id: 'a', firstName: 'Aarav', role: 'VIEWER' as const };

describe('closet detail', () => {
  it("knows the person's own role, and that only owners and editors change the closet", () => {
    expect(myRole([me, priya], 'p')).toBe('EDITOR');
    expect(myRole([me], 'stranger')).toBeNull();
    expect(canEdit('OWNER')).toBe(true);
    expect(canEdit('EDITOR')).toBe(true);
    expect(canEdit('VIEWER')).toBe(false);
    expect(canEdit(null)).toBe(false);
  });

  it('names who is in it, the person first as "you"', () => {
    expect(peopleLine([me], 'me')).toEqual({ key: 'onlyYou', names: [], others: 0 });
    expect(peopleLine([me, priya], 'me')).toEqual({ key: 'two', names: ['Priya'], others: 0 });
    expect(peopleLine([me, priya, neha], 'me')).toEqual({ key: 'three', names: ['Priya', 'Neha'], others: 0 });
    expect(peopleLine([me, priya, neha, aarav], 'me')).toEqual({ key: 'more', names: ['Priya'], others: 2 });
  });

  const piece = (id: string, variants: { size?: string | null; inStock?: boolean | null }[], buyable = true) => ({
    id,
    buyable,
    variants: variants.map((variant, index) => ({ id: `${id}-${index}`, ...variant })),
  });

  it('lets a piece be added only when it is sold here and some size is in stock', () => {
    expect(addable(piece('a', [{ size: 'M', inStock: true }]))).toBe(true);
    expect(addable(piece('b', [{ size: 'M', inStock: false }]))).toBe(false);
    expect(addable(piece('c', [{ size: null }], false))).toBe(false);
  });

  it('asks a size only for pieces with one to choose', () => {
    const oneSize = piece('a', [{ size: null }]);
    const sized = piece('b', [{ size: 'S' }, { size: 'M' }]);
    const onlySized = piece('c', [{ size: 'Free size' }]);
    expect(splitForBag([oneSize, sized, onlySized])).toEqual({ asIs: [oneSize], needSize: [sized, onlySized] });
  });

  it('offers Select all until every piece that can be added is ticked, then Clear', () => {
    const addableIds = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    expect(selectionLink(addableIds, new Set())).toBe('selectAll');
    expect(selectionLink(addableIds, new Set(['a', 'b']))).toBe('selectAll');
    expect(selectionLink(addableIds, new Set(addableIds))).toBe('clear');
    // A piece that cannot be added does not count either way.
    expect(selectionLink(['a'], new Set(['a', 'sold-out']))).toBe('clear');
    expect(selectionLink([], new Set())).toBeNull();
  });

  it('leaves out the one-size pieces whose only variant is in the bag already', () => {
    const inBag = piece('a', [{ size: null }]);
    const notInBag = piece('b', [{ size: null }]);
    const bag = new Set(['a-0', 'elsewhere']);
    expect(leaveOutInBag([inBag, notInBag], bag)).toEqual({ add: [notInBag], inBag: [inBag] });
    expect(leaveOutInBag([inBag, notInBag], new Set())).toEqual({ add: [inBag, notInBag], inBag: [] });
  });

  it('lets a piece be ticked only while some size of it is in stock and not in the bag already', () => {
    // S sold out, M in the bag: nothing left to pick.
    const kurta = piece('k', [
      { size: 'S', inStock: false },
      { size: 'M', inStock: true },
    ]);
    expect(addableNow(kurta, new Set(['k-1']))).toBe(false);
    expect(addableNow(kurta, new Set(['k-0']))).toBe(true);
    expect(addableNow(kurta, new Set())).toBe(true);
    // A one-variant piece with a size still needs it picked; in the bag, there is none to pick.
    const freeSize = piece('f', [{ size: 'Free Size' }]);
    expect(addableNow(freeSize, new Set(['f-0']))).toBe(false);
    expect(addableNow(freeSize, new Set())).toBe(true);
    const oneSize = piece('o', [{ size: null, inStock: null }]);
    expect(addableNow(oneSize, new Set(['o-0']))).toBe(false);
    expect(addableNow(oneSize, new Set(['elsewhere']))).toBe(true);
    expect(addableNow(piece('u', [{ size: null }], false), new Set())).toBe(false);
    // Only sizes can be picked: a variant with none does not keep a sized piece addable.
    const odd = piece('x', [{ size: null }, { size: 'M' }]);
    expect(addableNow(odd, new Set(['x-1']))).toBe(false);
  });

  it('leaves out a ticked piece whose every size left is in the bag, and drops one sold out since', () => {
    const allInBag = piece('k', [
      { size: 'S', inStock: false },
      { size: 'M', inStock: true },
    ]);
    const oneLeft = piece('a', [{ size: 'S' }, { size: 'M' }]);
    const freeSize = piece('f', [{ size: 'Free Size' }]);
    const soldOut = piece('s', [{ size: 'M', inStock: false }]);
    const bag = new Set(['k-1', 'a-0', 'f-0']);
    expect(leaveOutInBag([allInBag, oneLeft, freeSize, soldOut], bag)).toEqual({
      add: [oneLeft],
      inBag: [allInBag, freeSize],
    });
  });

  it('gives each photo the design height for its place, scaled to the column', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((index) => tilePhotoHeight(index, 173))).toEqual([
      200, 186, 180, 214, 190, 180, 200, 186,
    ]);
    expect(tilePhotoHeight(0, 346)).toBe(400);
    expect(tilePhotoHeight(1, 160)).toBe(172);
  });

  it("sizes a piece's card at the design's shape, smaller where the screen is short", () => {
    expect(pieceCardSize(390, null)).toEqual({ width: 358, height: 624 });
    expect(pieceCardSize(390, 700)).toEqual({ width: 358, height: 624 });
    expect(pieceCardSize(390, 312)).toEqual({ width: 179, height: 312 });
    expect(pieceCardSize(406, null)).toEqual({ width: 374, height: (374 * 624) / 358 });
  });
});
