import {
  clearTab,
  DISCOUNT_STEPS,
  filterRowChips,
  FILTER_TABS,
  paiseFromInput,
  priceTop,
  setPrice,
  shortPrice,
  tabCount,
  toggleCity,
  toggleStore,
} from '../domain/filterEditing';
import { NO_FILTERS, type FeedFilters, type StorePick } from '../domain/filters';

const label = (n: number): StorePick => ({ kind: 'LABEL', brand: `B${n}`, name: `B${n}` });

describe('tab counts', () => {
  it('counts a price or a discount as one, and every pick in the others', () => {
    const filters: FeedFilters = {
      ...NO_FILTERS,
      maxPricePaise: 300_000,
      minDiscountPercent: 20,
      colors: ['BLUE', 'BLACK'],
      cities: ['Ahmedabad'],
    };
    expect(tabCount(filters, 'price')).toBe(1);
    expect(tabCount(filters, 'discount')).toBe(1);
    expect(tabCount(filters, 'color')).toBe(2);
    expect(tabCount(filters, 'location')).toBe(1);
    expect(tabCount(filters, 'stores')).toBe(0);
    expect(tabCount(NO_FILTERS, 'price')).toBe(0);
  });
});

describe('picking', () => {
  it('ticks and unticks a store', () => {
    const fasino: StorePick = { kind: 'LOCAL', vendorId: 'v1', name: 'Fasino' };
    const once = toggleStore(NO_FILTERS, fasino);
    expect(once).toMatchObject({ stores: [fasino] });
    expect(toggleStore(once as FeedFilters, fasino)).toMatchObject({ stores: [] });
  });

  it("refuses a 21st big label or city, Core's limit, but always lets one be unticked", () => {
    const twenty = Array.from({ length: 20 }, (_, n) => label(n));
    const full: FeedFilters = { ...NO_FILTERS, stores: twenty, cities: twenty.map((store) => store.name) };
    expect(toggleStore(full, label(20))).toBe('limit');
    expect(toggleStore(full, { kind: 'LOCAL', vendorId: 'v1', name: 'Fasino' })).not.toBe('limit');
    expect(toggleCity(full, 'Mumbai')).toBe('limit');
    expect(toggleStore(full, label(0))).toMatchObject({ stores: twenty.slice(1) });
    expect(toggleCity(full, 'B0')).toMatchObject({ cities: twenty.slice(1).map((store) => store.name) });
  });
});

describe('price', () => {
  it("tops the slider at Core's highest price rounded up to the next ₹1,000", () => {
    expect(priceTop(499_900)).toBe(500_000);
    expect(priceTop(500_000)).toBe(500_000);
    // Always up, never to the nearest: a ₹4,200 piece must stay inside the slider.
    expect(priceTop(420_000)).toBe(500_000);
    expect(priceTop(59_900)).toBe(100_000);
    expect(priceTop(null)).toBe(500_000);
  });

  it('reads a typed price as whole rupees, ignoring the ₹ and commas, and nothing as no limit', () => {
    expect(paiseFromInput('₹3,000')).toBe(300_000);
    expect(paiseFromInput(' 750 ')).toBe(75_000);
    expect(paiseFromInput('')).toBeNull();
    expect(paiseFromInput('abc')).toBeNull();
  });

  it('treats either end of the slider as no limit, and never keeps the lowest above the highest', () => {
    const top = 500_000;
    expect(setPrice(NO_FILTERS, 0, top, top)).toMatchObject({ minPricePaise: null, maxPricePaise: null });
    expect(setPrice(NO_FILTERS, 50_000, 300_000, top)).toMatchObject({ minPricePaise: 50_000, maxPricePaise: 300_000 });
    expect(setPrice(NO_FILTERS, 400_000, 300_000, top)).toMatchObject({
      minPricePaise: 300_000,
      maxPricePaise: 400_000,
    });
    expect(setPrice(NO_FILTERS, 50_000, 900_000, top)).toMatchObject({ minPricePaise: 50_000, maxPricePaise: null });
  });

  it("offers the design's discounts", () => {
    expect(DISCOUNT_STEPS).toEqual([10, 20, 30, 40, 50]);
  });

  it('writes a round price short on a chip, and any other in full', () => {
    expect(shortPrice(300_000)).toBe('₹3k');
    expect(shortPrice(250_000)).toBe('₹2.5k');
    expect(shortPrice(1_000_000)).toBe('₹10k');
    expect(shortPrice(50_000)).toBe('₹500');
    expect(shortPrice(255_000)).toBe('₹2,550');
  });
});

describe("Discover's filter row", () => {
  const ALL: FeedFilters = {
    minPricePaise: 50_000,
    maxPricePaise: 300_000,
    minDiscountPercent: 20,
    stores: [label(1)],
    categories: [{ slug: 'kurtas', name: 'Kurtas' }],
    colors: ['BLUE'],
    materials: ['cotton'],
    cities: ['Ahmedabad'],
  };

  it("shows the design's plain chips when no filter is on", () => {
    expect(filterRowChips(NO_FILTERS)).toEqual({ on: [], plain: ['stores', 'price', 'product', 'color', 'location'] });
  });

  it("puts the filters that are on first, in the tabs' order, and leaves them out of the plain chips", () => {
    // Design screen "FilterApplied": Under ₹3k, Blue, then Stores, Product, Location.
    const priceAndBlue: FeedFilters = { ...NO_FILTERS, colors: ['BLUE'], maxPricePaise: 300_000 };
    expect(filterRowChips(priceAndBlue)).toEqual({ on: ['price', 'color'], plain: ['stores', 'product', 'location'] });
    // Discount and Material have no plain chip, but show when they are on.
    const discountAndCotton: FeedFilters = { ...NO_FILTERS, minDiscountPercent: 20, materials: ['cotton'] };
    expect(filterRowChips(discountAndCotton).on).toEqual(['discount', 'material']);
  });

  it('clears one filter and keeps the others', () => {
    for (const tab of FILTER_TABS) {
      const cleared = clearTab(ALL, tab);
      expect(tabCount(cleared, tab)).toBe(0);
      for (const other of FILTER_TABS.filter((t) => t !== tab)) expect(tabCount(cleared, other)).toBe(1);
    }
    expect(clearTab(ALL, 'price')).toMatchObject({ minPricePaise: null, maxPricePaise: null });
  });
});
