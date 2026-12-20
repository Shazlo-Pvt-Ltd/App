import { feedInputKey, NO_FILTERS, readFilters, toFeedInput, type FeedFilters } from '../domain/filters';

const zara = { kind: 'LABEL', brand: 'Zara', name: 'Zara' } as const;
const fasino = { kind: 'LOCAL', vendorId: 'v-1', name: 'Fasino' } as const;

const some: FeedFilters = {
  ...NO_FILTERS,
  minPricePaise: 50_000,
  maxPricePaise: 300_000,
  minDiscountPercent: 20,
  stores: [fasino, zara],
  categories: [{ slug: 'kurtas', name: 'Kurtas' }],
  colors: ['BLUE', 'BLACK'],
  materials: ['cotton'],
  cities: ['Ahmedabad'],
};

describe('toFeedInput', () => {
  it('asks Core for the collection alone when no filter is on', () => {
    expect(toFeedInput('WOMEN', NO_FILTERS)).toEqual({ gender: 'WOMEN' });
  });

  it("sends each filter in Core's own field, local stores by id and labels by name", () => {
    expect(toFeedInput('MEN', some)).toEqual({
      gender: 'MEN',
      minPricePaise: 50_000,
      maxPricePaise: 300_000,
      minDiscountPercent: 20,
      vendorIds: ['v-1'],
      brands: ['Zara'],
      categories: ['kurtas'],
      colors: ['BLUE', 'BLACK'],
      fabric: ['cotton'],
      cities: ['Ahmedabad'],
    });
  });

  it('leaves out a price end that is open', () => {
    expect(toFeedInput('WOMEN', { ...NO_FILTERS, maxPricePaise: 300_000 })).toEqual({
      gender: 'WOMEN',
      maxPricePaise: 300_000,
    });
  });
});

describe('feedInputKey', () => {
  it('is the same whatever order the choices were picked in', () => {
    const reordered: FeedFilters = { ...some, stores: [zara, fasino], colors: ['BLACK', 'BLUE'] };
    expect(feedInputKey(toFeedInput('WOMEN', reordered))).toBe(feedInputKey(toFeedInput('WOMEN', some)));
  });

  it('differs when the collection or any filter differs', () => {
    const key = feedInputKey(toFeedInput('WOMEN', some));
    expect(feedInputKey(toFeedInput('MEN', some))).not.toBe(key);
    expect(feedInputKey(toFeedInput('WOMEN', { ...some, colors: ['BLUE'] }))).not.toBe(key);
    expect(feedInputKey(toFeedInput('WOMEN', { ...some, minDiscountPercent: 10 }))).not.toBe(key);
  });
});

describe('readFilters', () => {
  it('reads back what was stored', () => {
    expect(readFilters(JSON.parse(JSON.stringify(some)))).toEqual(some);
  });

  it('gives no filters for nothing, or for something that is not filters', () => {
    expect(readFilters(undefined)).toEqual(NO_FILTERS);
    expect(readFilters('blue')).toEqual(NO_FILTERS);
    expect(readFilters([1, 2])).toEqual(NO_FILTERS);
  });

  it('never keeps what Core would refuse: prices below zero or the wrong way round, a discount outside 1 to 99', () => {
    expect(readFilters({ minPricePaise: -1, maxPricePaise: 200 })).toMatchObject({
      minPricePaise: null,
      maxPricePaise: 200,
    });
    expect(readFilters({ minPricePaise: 500, maxPricePaise: 100 })).toMatchObject({
      minPricePaise: null,
      maxPricePaise: null,
    });
    expect(readFilters({ minPricePaise: 1.5 })).toMatchObject({ minPricePaise: null });
    expect(readFilters({ minDiscountPercent: 0 })).toMatchObject({ minDiscountPercent: null });
    expect(readFilters({ minDiscountPercent: 100 })).toMatchObject({ minDiscountPercent: null });
    expect(readFilters({ minDiscountPercent: 99 })).toMatchObject({ minDiscountPercent: 99 });
  });

  it("keeps at most Core's 20 cities and 20 labels, and drops blanks, repeats and unknown colours", () => {
    const cities = Array.from({ length: 25 }, (_, index) => `City ${index}`);
    const labels = Array.from({ length: 25 }, (_, index) => ({ kind: 'LABEL', brand: `B${index}`, name: `B${index}` }));
    const read = readFilters({
      cities: [...cities, ' ', 'City 0'],
      stores: [...labels, fasino, { kind: 'LOCAL', vendorId: '', name: 'x' }, { kind: 'OTHER' }],
      colors: ['BLUE', 'MAROON', 'BLUE'],
      materials: ['cotton', 'cotton', 7],
      categories: [{ slug: 'kurtas', name: 'Kurtas' }, { slug: '' }, 'jeans'],
    });
    expect(read.cities).toHaveLength(20);
    expect(read.stores.filter((store) => store.kind === 'LABEL')).toHaveLength(20);
    expect(read.stores).toContainEqual(fasino);
    expect(read.colors).toEqual(['BLUE']);
    expect(read.materials).toEqual(['cotton']);
    expect(read.categories).toEqual([{ slug: 'kurtas', name: 'Kurtas' }]);
  });
});
