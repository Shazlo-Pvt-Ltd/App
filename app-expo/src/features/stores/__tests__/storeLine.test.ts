import { gendersLine, storeTarget } from '../domain/storeLine';

describe("a store card's collections", () => {
  it.each([
    [['WOMEN'], ['women']],
    [['MEN'], ['men']],
    [
      ['WOMEN', 'MEN'],
      ['women', 'men'],
    ],
    [
      ['MEN', 'WOMEN'],
      ['women', 'men'],
    ],
    // Core counts a unisex piece for both collections.
    [['UNISEX'], ['women', 'men']],
    [
      ['WOMEN', 'UNISEX'],
      ['women', 'men'],
    ],
    [
      ['MEN', 'UNISEX'],
      ['women', 'men'],
    ],
    [
      ['UNISEX', 'MEN', 'WOMEN'],
      ['women', 'men'],
    ],
    [['WOMEN', 'WOMEN'], ['women']],
    [[], []],
    [['KIDS'], []],
  ])('reads %j as %j: Women before Men, each once', (genders, words) => {
    expect(gendersLine(genders)).toEqual(words);
  });
});

describe('the deck a store card opens', () => {
  it('opens a local store by its vendor and a big label by its brand', () => {
    expect(storeTarget({ kind: 'LOCAL', vendorId: 'v-1', brand: null, name: 'Bulbul Fashions' })).toEqual({
      kind: 'LOCAL',
      id: 'v-1',
      name: 'Bulbul Fashions',
    });
    expect(storeTarget({ kind: 'LABEL', vendorId: null, brand: 'Zara', name: 'Zara' })).toEqual({
      kind: 'LABEL',
      id: 'Zara',
      name: 'Zara',
    });
  });

  it('keeps the id as Core gave it, even when the card carries both', () => {
    expect(storeTarget({ kind: 'LOCAL', vendorId: 'v-1', brand: 'Zara', name: 'Kalki' })).toEqual({
      kind: 'LOCAL',
      id: 'v-1',
      name: 'Kalki',
    });
    expect(storeTarget({ kind: 'LABEL', vendorId: 'v-1', brand: ' Zara ', name: 'Zara' })).toEqual({
      kind: 'LABEL',
      id: ' Zara ',
      name: 'Zara',
    });
  });

  it.each([
    ['a local store without a vendor', { kind: 'LOCAL', vendorId: null, brand: 'Zara', name: 'Zara' }],
    ['a local store with a blank vendor', { kind: 'LOCAL', vendorId: '', brand: null, name: 'Kalki' }],
    ['a big label without a brand', { kind: 'LABEL', vendorId: 'v-1', brand: null, name: 'Zara' }],
    ['a big label with a blank brand', { kind: 'LABEL', vendorId: null, brand: '  ', name: 'Zara' }],
    ['a kind the app does not know', { kind: 'MARKET', vendorId: 'v-1', brand: 'Zara', name: 'Zara' }],
  ])('skips %s', (_, card) => {
    expect(storeTarget(card)).toBeNull();
  });
});
