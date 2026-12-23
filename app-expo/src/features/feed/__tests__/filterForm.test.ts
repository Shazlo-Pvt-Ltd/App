import {
  brandPick,
  brandPicked,
  matchShops,
  NO_CHOICES,
  offeredBy,
  parseRupees,
  PRICE_STEP_RUPEES,
  priceBounds,
  priceFilter,
  priceSelection,
  sameFabric,
  titleCase,
  toggle,
} from '../domain/filterForm';
import { DEFAULT_FILTERS, MAX_PER_LIST, pickCount, reconcile } from '../domain/filters';

const twenty = Array.from({ length: MAX_PER_LIST }, (_, index) => `slug-${index + 1}`);

describe('the price slider', () => {
  it('moves in ₹100 steps', () => {
    expect(PRICE_STEP_RUPEES).toBe(100);
  });

  it('floors the lowest price and ceils the highest to whole ₹100 steps', () => {
    // ₹449 to ₹2,999.50
    expect(priceBounds({ minPaise: 44_900, maxPaise: 299_950 })).toEqual({ min: 400, max: 3000 });
    // Already on the grid: unchanged.
    expect(priceBounds({ minPaise: 50_000, maxPaise: 300_000 })).toEqual({ min: 500, max: 3000 });
    // ₹0.50 to ₹100.01
    expect(priceBounds({ minPaise: 50, maxPaise: 10_001 })).toEqual({ min: 0, max: 200 });
  });

  it('keeps one step between the ends when every piece costs the same', () => {
    expect(priceBounds({ minPaise: 120_000, maxPaise: 120_000 })).toEqual({ min: 1200, max: 1300 });
  });

  it('has no bounds when Core has no range', () => {
    expect(priceBounds(null)).toBeNull();
  });

  it('puts an unset price at its end and a set one where it is, inside the bounds', () => {
    const bounds = { min: 400, max: 3000 };
    expect(priceSelection(DEFAULT_FILTERS, bounds)).toEqual({ low: 400, high: 3000 });
    expect(priceSelection({ ...DEFAULT_FILTERS, minPricePaise: 50_000, maxPricePaise: 200_000 }, bounds)).toEqual({
      low: 500,
      high: 2000,
    });
    // Past the ends: held at them, never crossed.
    expect(priceSelection({ ...DEFAULT_FILTERS, minPricePaise: 10_000, maxPricePaise: 900_000 }, bounds)).toEqual({
      low: 400,
      high: 3000,
    });
    expect(priceSelection({ ...DEFAULT_FILTERS, minPricePaise: 250_000, maxPricePaise: 100_000 }, bounds)).toEqual({
      low: 1000,
      high: 1000,
    });
  });

  it('sends nothing for the full range, and only the end that moved off its bound', () => {
    const bounds = { min: 400, max: 3000 };
    expect(priceFilter(400, 3000, bounds)).toEqual({ minPricePaise: null, maxPricePaise: null });
    expect(priceFilter(500, 3000, bounds)).toEqual({ minPricePaise: 50_000, maxPricePaise: null });
    expect(priceFilter(400, 2000, bounds)).toEqual({ minPricePaise: null, maxPricePaise: 200_000 });
    expect(priceFilter(500, 2000, bounds)).toEqual({ minPricePaise: 50_000, maxPricePaise: 200_000 });
  });
});

describe('the price fields', () => {
  it('read the rupees from the digits alone', () => {
    expect(parseRupees('3000')).toBe(3000);
    expect(parseRupees('₹3,000')).toBe(3000);
    expect(parseRupees('₹1,59,800')).toBe(159_800);
    expect(parseRupees(' 45 ')).toBe(45);
    expect(parseRupees('0')).toBe(0);
  });

  it('read nothing from a field with no digits', () => {
    expect(parseRupees('')).toBeNull();
    expect(parseRupees('₹')).toBeNull();
    expect(parseRupees(',.-')).toBeNull();
  });
});

describe('fabric names', () => {
  it('start each word with a capital and keep the other letters', () => {
    expect(titleCase('cotton')).toBe('Cotton');
    expect(titleCase('cotton silk')).toBe('Cotton Silk');
    expect(titleCase('denim / chanderi')).toBe('Denim / Chanderi');
    expect(titleCase('poly-blend')).toBe('Poly-Blend');
    expect(titleCase('Linen')).toBe('Linen');
    expect(titleCase('eCo yarn')).toBe('ECo Yarn');
    expect(titleCase('')).toBe('');
  });

  it('are one fabric whatever their case', () => {
    expect(sameFabric('cotton', 'Cotton')).toBe(true);
    expect(sameFabric('cotton', 'linen')).toBe(false);
  });
});

describe('ticking a chip', () => {
  it('adds a value and takes it off again', () => {
    const on = toggle(['kurtas'], 'dresses');
    expect(on).toEqual({ list: ['kurtas', 'dresses'], refused: false });
    expect(toggle(on.list, 'kurtas')).toEqual({ list: ['dresses'], refused: false });
  });

  it('refuses a 21st value and changes nothing, yet still lets one go', () => {
    const full = toggle(twenty, 'slug-21');
    expect(full.refused).toBe(true);
    expect(full.list).toBe(twenty);

    const off = toggle(twenty, 'slug-5');
    expect(off.refused).toBe(false);
    expect(off.list).toHaveLength(MAX_PER_LIST - 1);
    expect(toggle(twenty.slice(0, 19), 'slug-21').refused).toBe(false);
  });

  it('takes its own cap and its own sameness', () => {
    expect(toggle(['a', 'b'], 'c', 2).refused).toBe(true);
    expect(toggle(['Cotton'], 'cotton', MAX_PER_LIST, sameFabric)).toEqual({ list: [], refused: false });
  });
});

describe('brand chips', () => {
  const zara = { kind: 'LABEL' as const, id: 'Zara' };
  const bulbul = { kind: 'LOCAL' as const, id: 'vendor-1' };

  it('put a label in brands and a local store in vendorIds', () => {
    const labelled = brandPick(DEFAULT_FILTERS, zara);
    expect(labelled).toEqual({ filters: { ...DEFAULT_FILTERS, brands: ['Zara'] }, refused: false });

    const both = brandPick(labelled.filters, bulbul).filters;
    expect(both.brands).toEqual(['Zara']);
    expect(both.vendorIds).toEqual(['vendor-1']);
    expect(brandPicked(both, zara)).toBe(true);
    expect(brandPicked(both, bulbul)).toBe(true);
    // A label never matches a vendor with the same id, nor the other way round.
    expect(brandPicked(both, { kind: 'LOCAL', id: 'Zara' })).toBe(false);

    const unpicked = brandPick(both, zara).filters;
    expect(unpicked.brands).toEqual([]);
    expect(unpicked.vendorIds).toEqual(['vendor-1']);
  });

  it('refuses a 21st in one list and leaves the filters as they were', () => {
    const full = { ...DEFAULT_FILTERS, brands: twenty };
    const result = brandPick(full, { kind: 'LABEL', id: 'Mango' });
    expect(result.refused).toBe(true);
    expect(result.filters).toBe(full);
    // The other list still has room.
    expect(brandPick(full, bulbul).refused).toBe(false);
  });
});

describe('what the options offer', () => {
  it('becomes what reconcile takes: slugs, fabric names, colours, labels and local stores apart', () => {
    const choices = {
      priceRange: { minPaise: 40_000, maxPaise: 300_000 },
      categories: [{ slug: 'kurtas', name: 'Kurtas' }],
      colors: ['BLUE' as const],
      materials: [{ name: 'cotton' }],
      brands: [
        { kind: 'LABEL' as const, id: 'Zara', name: 'Zara', city: null, photoUrl: null },
        { kind: 'LOCAL' as const, id: 'vendor-1', name: 'Bulbul Fashions', city: 'Satellite', photoUrl: null },
      ],
    };
    expect(offeredBy(choices)).toEqual({
      priceRange: { minPaise: 40_000, maxPaise: 300_000 },
      categories: ['kurtas'],
      fabrics: ['cotton'],
      colors: ['BLUE'],
      brands: ['Zara'],
      vendorIds: ['vendor-1'],
    });

    const picked = {
      ...DEFAULT_FILTERS,
      categories: ['kurtas', 'sarees'],
      fabrics: ['Cotton'],
      brands: ['Zara', 'Mango'],
      vendorIds: ['vendor-1'],
    };
    expect(reconcile(picked, offeredBy(choices))).toEqual({ ...picked, categories: ['kurtas'], brands: ['Zara'] });
  });

  it('offers nothing while there are no options', () => {
    expect(offeredBy(NO_CHOICES)).toEqual({
      priceRange: null,
      categories: [],
      fabrics: [],
      colors: [],
      brands: [],
      vendorIds: [],
    });
  });
});

describe('the Shops search', () => {
  const shop = (kind: 'LOCAL' | 'LABEL', name: string, city: string | null = null) => ({
    kind,
    id: name,
    name,
    city,
    photoUrl: null,
  });
  const shops = [
    shop('LOCAL', 'Bandhej House', 'Bodakdev'),
    shop('LOCAL', 'Bulbul Fashions', 'Satellite'),
    shop('LABEL', 'Zara'),
    shop('LOCAL', 'Kalki Studio', 'Navrangpura'),
    shop('LABEL', 'Mango'),
  ];
  const names = (list: readonly { name: string }[]) => list.map((each) => each.name);

  it("keeps every shop for an empty search, local shops and big labels apart, in Core's order", () => {
    const all = matchShops(shops, '  ');
    expect(names(all.local)).toEqual(['Bandhej House', 'Bulbul Fashions', 'Kalki Studio']);
    expect(names(all.labels)).toEqual(['Zara', 'Mango']);
  });

  it('matches a name or a city anywhere, ignoring case and spaces at the ends', () => {
    expect(names(matchShops(shops, ' bul ').local)).toEqual(['Bulbul Fashions']);
    expect(names(matchShops(shops, 'NAVRANG').local)).toEqual(['Kalki Studio']);
    expect(names(matchShops(shops, 'an').local)).toEqual(['Bandhej House', 'Kalki Studio']);
    expect(names(matchShops(shops, 'an').labels)).toEqual(['Mango']);
    expect(matchShops(shops, 'xyz')).toEqual({ local: [], labels: [] });
  });
});

describe("the rail's counts", () => {
  it('counts the picks of each type, Price as one, shops and labels together', () => {
    const filters = {
      ...DEFAULT_FILTERS,
      minPricePaise: 50_000,
      maxPricePaise: 300_000,
      categories: ['kurtas', 'sarees'],
      fabrics: ['cotton'],
      colors: ['BLUE' as const, 'PINK' as const, 'BLACK' as const],
      brands: ['Zara'],
      vendorIds: ['vendor-1', 'vendor-2'],
    };
    expect(pickCount(filters, 'price')).toBe(1);
    expect(pickCount(filters, 'brand')).toBe(3);
    expect(pickCount(filters, 'category')).toBe(2);
    expect(pickCount(filters, 'fabric')).toBe(1);
    expect(pickCount(filters, 'color')).toBe(3);
    expect(pickCount(filters, 'size')).toBe(0);
    expect(pickCount(filters, 'all')).toBe(0);
    expect(pickCount({ ...DEFAULT_FILTERS, maxPricePaise: 100_000 }, 'price')).toBe(1);
    expect(pickCount(DEFAULT_FILTERS, 'price')).toBe(0);
  });
});
