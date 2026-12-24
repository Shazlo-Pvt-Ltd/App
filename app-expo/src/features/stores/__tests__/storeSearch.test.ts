import { storesMatching } from '../domain/storeSearch';

const names = (...list: string[]) => list.map((name) => ({ name }));
const stores = names('Bonkers Corner', 'Bulbul Fashions', 'H&M', 'ZARA', 'રંગ');

describe('the stores a search finds', () => {
  it.each([
    ['the start of a name', 'bul', ['Bulbul Fashions']],
    ['the middle of a name', 'corn', ['Bonkers Corner']],
    ['the end of a name', 'ions', ['Bulbul Fashions']],
    ['across a space', 'rs co', ['Bonkers Corner']],
    ['small letters for a name in capitals', 'zara', ['ZARA']],
    ['capitals for a name in small letters', 'BULBUL', ['Bulbul Fashions']],
    ['a sign, taken as it is', 'h&m', ['H&M']],
    ['a pattern sign, never as a pattern', '.', []],
    ['a script without capitals', 'રં', ['રંગ']],
    ['nothing alike', 'xyz', []],
  ])('matches %s', (_, search, found) => {
    expect(storesMatching(stores, search).map((store) => store.name)).toEqual(found);
  });

  it('finds every match, in the order given', () => {
    expect(storesMatching(stores, 'b')).toEqual(names('Bonkers Corner', 'Bulbul Fashions'));
    expect(storesMatching(names('Zara', 'Bazaar'), 'za')).toEqual(names('Zara', 'Bazaar'));
  });

  it('finds every store for an empty search', () => {
    expect(storesMatching(stores, '')).toEqual(stores);
  });
});
