import { NO_FILTERS } from '../domain/filters';
import { discoverCollection } from '../filters/discoverCollection';
import { feedFilters } from '../filters/feedFilterStore';
import { showStore } from '../filters/showStore';

beforeEach(() => {
  feedFilters.clearAll();
  discoverCollection.set('WOMEN');
});

describe('showing one store in Discover (P5 decision D2)', () => {
  it("shows a store alone in the collection Discover shows, clearing only that collection's other filters", () => {
    feedFilters.set('WOMEN', { ...NO_FILTERS, colors: ['BLUE'], maxPricePaise: 300_000 });
    feedFilters.set('MEN', { ...NO_FILTERS, colors: ['BLACK'], minDiscountPercent: 20 });
    discoverCollection.set('MEN');

    expect(showStore({ kind: 'LABEL', vendorId: null, brand: 'Zara', name: 'Zara', genders: ['WOMEN', 'MEN'] })).toBe(
      true,
    );
    expect(discoverCollection.get()).toBe('MEN');
    expect(feedFilters.get('MEN')).toEqual({ ...NO_FILTERS, stores: [{ kind: 'LABEL', brand: 'Zara', name: 'Zara' }] });
    expect(feedFilters.get('WOMEN')).toEqual({ ...NO_FILTERS, colors: ['BLUE'], maxPricePaise: 300_000 });
  });

  it('switches Discover to the one collection a store sells in', () => {
    discoverCollection.set('MEN');
    showStore({ kind: 'LOCAL', vendorId: 'v-1', brand: null, name: 'Bulbul Fashions', genders: ['WOMEN'] });
    expect(discoverCollection.get()).toBe('WOMEN');
    expect(feedFilters.get('WOMEN')).toEqual({
      ...NO_FILTERS,
      stores: [{ kind: 'LOCAL', vendorId: 'v-1', name: 'Bulbul Fashions' }],
    });
    expect(feedFilters.get('MEN')).toEqual(NO_FILTERS);
  });

  it('tells Discover when its collection changes', () => {
    const heard = jest.fn();
    const stop = discoverCollection.subscribe(heard);
    showStore({ kind: 'LABEL', vendorId: null, brand: 'Zara', name: 'Zara', genders: ['MEN'] });
    expect(heard).toHaveBeenCalled();
    stop();
  });

  it('changes nothing for a store Core sent without the id the feed needs', () => {
    feedFilters.set('WOMEN', { ...NO_FILTERS, colors: ['BLUE'] });
    expect(showStore({ kind: 'LOCAL', vendorId: null, brand: null, name: 'Fasino', genders: ['MEN'] })).toBe(false);
    expect(showStore({ kind: 'LABEL', vendorId: null, brand: null, name: 'Zara', genders: ['MEN'] })).toBe(false);
    expect(discoverCollection.get()).toBe('WOMEN');
    expect(feedFilters.get('WOMEN')).toEqual({ ...NO_FILTERS, colors: ['BLUE'] });
  });
});
