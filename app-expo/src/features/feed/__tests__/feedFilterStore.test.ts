import { NO_FILTERS, type FeedFilters } from '../domain/filters';
import { createFeedFilterStore, type FilterPrefs } from '../filters/feedFilterStore';

function fakePrefs(): FilterPrefs & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getString: (key) => values.get(key),
    setString: (key, value) => values.set(key, value),
    remove: (key) => {
      values.delete(key);
    },
  };
}

const blue: FeedFilters = { ...NO_FILTERS, colors: ['BLUE'] };

describe('the feed filter store', () => {
  it('keeps WOMAN and MAN apart, and gives back what was set after the app reopens', () => {
    const prefs = fakePrefs();
    const store = createFeedFilterStore(prefs);
    expect(store.get('WOMEN')).toEqual(NO_FILTERS);
    store.set('WOMEN', blue);
    expect(store.get('WOMEN')).toEqual(blue);
    expect(store.get('MEN')).toEqual(NO_FILTERS);

    const reopened = createFeedFilterStore(prefs);
    expect(reopened.get('WOMEN')).toEqual(blue);
  });

  it('gives the same object until something changes, and tells listeners when it does', () => {
    const store = createFeedFilterStore(fakePrefs());
    const listener = jest.fn();
    store.subscribe(listener);
    const first = store.get('WOMEN');
    expect(store.get('WOMEN')).toBe(first);
    store.set('WOMEN', blue);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get('WOMEN')).not.toBe(first);
  });

  it('forgets both collections on clearAll (a person leaving), and stores nothing for no filters', () => {
    const prefs = fakePrefs();
    const store = createFeedFilterStore(prefs);
    const listener = jest.fn();
    store.subscribe(listener);
    store.set('WOMEN', blue);
    store.set('MEN', blue);
    store.clearAll();
    expect(store.get('WOMEN')).toEqual(NO_FILTERS);
    expect(store.get('MEN')).toEqual(NO_FILTERS);
    expect(prefs.values.size).toBe(0);
    expect(listener).toHaveBeenCalledTimes(3);
    store.set('WOMEN', NO_FILTERS);
    expect(prefs.values.size).toBe(0);
  });

  it('reads unreadable or refused filters as none', () => {
    const prefs = fakePrefs();
    prefs.values.set('feed.filters.women', '{not json');
    prefs.values.set('feed.filters.men', JSON.stringify({ minDiscountPercent: 100, colors: ['BLUE'] }));
    const store = createFeedFilterStore(prefs);
    expect(store.get('WOMEN')).toEqual(NO_FILTERS);
    expect(store.get('MEN')).toEqual({ ...NO_FILTERS, colors: ['BLUE'] });
  });
});
