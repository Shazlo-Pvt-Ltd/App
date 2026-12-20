import { addable, canEdit, myRole, peopleLine, splitForBag } from '../domain/closetDetail';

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

  const piece = (id: string, variants: { size?: string | null; inStock?: boolean }[], buyable = true) => ({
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
});
