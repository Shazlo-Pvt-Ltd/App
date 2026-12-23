import {
  activeSections,
  DEFAULT_FILTERS,
  feedInputKey,
  FILTER_SECTIONS,
  isFiltered,
  MAX_PER_LIST,
  reconcile,
  SIZE_FILTER_AVAILABLE,
  toFeedInput,
  type FeedFilters,
  type OfferedFilters,
} from '../domain/filters';

const filters = (overrides: Partial<FeedFilters> = {}): FeedFilters => ({ ...DEFAULT_FILTERS, ...overrides });

describe('toFeedInput', () => {
  it('asks for the collection alone when nothing else is picked', () => {
    expect(toFeedInput(DEFAULT_FILTERS)).toEqual({ gender: 'WOMEN' });
    expect(toFeedInput(filters({ gender: 'MEN' }))).toEqual({ gender: 'MEN' });
  });

  it('sends no gender for All, so Core shows every collection', () => {
    expect(toFeedInput(filters({ gender: 'ALL' }))).toEqual({});
  });

  it('sends every pick, and leaves out empty lists and unset prices', () => {
    const input = toFeedInput(
      filters({
        minPricePaise: 50_000,
        categories: ['kurtas'],
        fabrics: ['Cotton'],
        colors: ['BLUE'],
        brands: ['Label'],
        vendorIds: ['v1'],
      }),
    );

    expect(input).toEqual({
      gender: 'WOMEN',
      minPricePaise: 50_000,
      categories: ['kurtas'],
      fabric: ['Cotton'],
      colors: ['BLUE'],
      brands: ['Label'],
      vendorIds: ['v1'],
    });
    expect(input).not.toHaveProperty('maxPricePaise');
  });

  it('never sends sizes, which Core cannot take yet', () => {
    const input = toFeedInput(filters({ sizes: ['M', 'L'] }));

    expect(input).toEqual({ gender: 'WOMEN' });
    expect(input).not.toHaveProperty('sizes');
  });

  it("asks a local store's deck for that store only, in place of the person's brand and store picks", () => {
    const picked = filters({ brands: ['Label'], vendorIds: ['v1', 'v2'], categories: ['kurtas'] });

    expect(toFeedInput(picked, { kind: 'LOCAL', vendorId: 'v9', name: 'Neighbourhood' })).toEqual({
      gender: 'WOMEN',
      categories: ['kurtas'],
      vendorIds: ['v9'],
    });
  });

  it("asks a label's deck for that brand only, in place of the person's brand and store picks", () => {
    const picked = filters({ brands: ['Label'], vendorIds: ['v1'], maxPricePaise: 300_000 });

    expect(toFeedInput(picked, { kind: 'LABEL', brand: 'Zara', name: 'Zara' })).toEqual({
      gender: 'WOMEN',
      maxPricePaise: 300_000,
      brands: ['Zara'],
    });
  });

  it('gives the deck its own lists, so a change to them later never reaches a sent input', () => {
    const categories = ['kurtas'];
    const input = toFeedInput(filters({ categories }));

    expect(input.categories).toEqual(categories);
    expect(input.categories).not.toBe(categories);
  });
});

describe('feedInputKey', () => {
  it('is the same for reordered keys and lists, and for empty or null values left out', () => {
    const a = feedInputKey({ gender: 'WOMEN', categories: ['tops', 'kurtas'], colors: ['PINK', 'BLUE'] });
    const b = feedInputKey({
      colors: ['BLUE', 'PINK'],
      brands: [],
      minPricePaise: null,
      categories: ['kurtas', 'tops'],
      gender: 'WOMEN',
      vendorIds: undefined,
    });

    expect(a).toBe(b);
    expect(feedInputKey({ categories: ['kurtas', 'kurtas'] })).toBe(feedInputKey({ categories: ['kurtas'] }));
  });

  it('changes when any value does', () => {
    const base = feedInputKey({ gender: 'WOMEN', minPricePaise: 50_000 });

    expect(feedInputKey({ gender: 'MEN', minPricePaise: 50_000 })).not.toBe(base);
    expect(feedInputKey({ gender: 'WOMEN', minPricePaise: 60_000 })).not.toBe(base);
    expect(feedInputKey({ gender: 'WOMEN', minPricePaise: 50_000, fabric: ['Silk'] })).not.toBe(base);
    expect(feedInputKey({ minPricePaise: 50_000 })).not.toBe(base);
    // A price is not a list: the min and max of the same number are different inputs.
    expect(feedInputKey({ maxPricePaise: 50_000 })).not.toBe(feedInputKey({ minPricePaise: 50_000 }));
  });
});

describe('activeSections and isFiltered', () => {
  it('counts the collection alone as no filter', () => {
    expect(activeSections(DEFAULT_FILTERS).size).toBe(0);
    expect(isFiltered(filters({ gender: 'MEN' }))).toBe(false);
    expect(isFiltered(filters({ gender: 'ALL' }))).toBe(false);
  });

  it('marks each section with something picked', () => {
    expect([...activeSections(filters({ maxPricePaise: 300_000 }))]).toEqual(['price']);
    expect([...activeSections(filters({ minPricePaise: 50_000 }))]).toEqual(['price']);
    expect([...activeSections(filters({ categories: ['kurtas'] }))]).toEqual(['category']);
    expect([...activeSections(filters({ fabrics: ['Silk'] }))]).toEqual(['fabric']);
    expect([...activeSections(filters({ colors: ['BLACK'] }))]).toEqual(['color']);
    expect([...activeSections(filters({ brands: ['Label'] }))]).toEqual(['brand']);
    expect([...activeSections(filters({ vendorIds: ['v1'] }))]).toEqual(['brand']);
    expect([...activeSections(filters({ sizes: ['M'] }))]).toEqual(['size']);
    expect(isFiltered(filters({ sizes: ['M'] }))).toBe(true);
  });

  it('never marks All, the section that is the whole page', () => {
    const everything = filters({
      minPricePaise: 1,
      categories: ['a'],
      fabrics: ['b'],
      colors: ['GREY'],
      brands: ['c'],
      sizes: ['S'],
    });

    expect(activeSections(everything).has('all')).toBe(false);
    expect(activeSections(everything).size).toBe(6);
  });
});

describe('the sections shown', () => {
  it('leaves Size out while Core has no size filter', () => {
    expect(SIZE_FILTER_AVAILABLE).toBe(false);
    expect(FILTER_SECTIONS).not.toContain('size');
    expect(FILTER_SECTIONS).toEqual(['all', 'brand', 'price', 'category', 'fabric', 'color']);
  });

  it("takes Core's limit of 20 a list", () => {
    expect(MAX_PER_LIST).toBe(20);
  });
});

describe('reconcile', () => {
  const offered: OfferedFilters = {
    priceRange: { minPaise: 30_000, maxPaise: 500_000 },
    categories: ['kurtas', 'tops'],
    fabrics: ['cotton', 'Silk'],
    colors: ['BLACK', 'BLUE'],
    brands: ['Label'],
    vendorIds: ['v1'],
  };

  it('drops picks the collection does not offer', () => {
    const next = reconcile(
      filters({
        categories: ['kurtas', 'sarees'],
        colors: ['BLUE', 'PINK'],
        brands: ['Label', 'Gone'],
        vendorIds: ['v1', 'v2'],
      }),
      offered,
    );

    expect(next.categories).toEqual(['kurtas']);
    expect(next.colors).toEqual(['BLUE']);
    expect(next.brands).toEqual(['Label']);
    expect(next.vendorIds).toEqual(['v1']);
  });

  it('keeps a fabric that differs only in case, as Core compares them', () => {
    const next = reconcile(filters({ fabrics: ['Cotton', 'silk', 'Linen'] }), offered);

    expect(next.fabrics).toEqual(['Cotton', 'silk']);
  });

  it('clears a price outside the new range and keeps one inside it', () => {
    expect(reconcile(filters({ minPricePaise: 10_000, maxPricePaise: 300_000 }), offered)).toMatchObject({
      minPricePaise: null,
      maxPricePaise: 300_000,
    });
    expect(reconcile(filters({ minPricePaise: 50_000, maxPricePaise: 900_000 }), offered)).toMatchObject({
      minPricePaise: 50_000,
      maxPricePaise: null,
    });
  });

  it('clears both prices when the collection has no price range', () => {
    expect(
      reconcile(filters({ minPricePaise: 50_000, maxPricePaise: 300_000 }), { ...offered, priceRange: null }),
    ).toMatchObject({ minPricePaise: null, maxPricePaise: null });
  });

  it('keeps the collection and sizes, and gives back the same filters when nothing was dropped', () => {
    const picked = filters({ gender: 'MEN', categories: ['tops'], fabrics: ['COTTON'], sizes: ['M'] });

    expect(reconcile(picked, offered)).toBe(picked);
    expect(reconcile(filters({ gender: 'MEN', categories: ['x'], sizes: ['M'] }), offered)).toMatchObject({
      gender: 'MEN',
      categories: [],
      sizes: ['M'],
    });
  });
});
