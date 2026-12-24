import type { ApolloClient } from '@apollo/client';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { print, type DocumentNode } from 'graphql';

import { AppError } from '../../../infrastructure/graphql/errors';
import { DEFAULT_FILTERS } from '../domain/filters';
import { fetchSlate } from '../api/feed';
import { FEED_FILTER_OPTIONS, FILTER_BRANDS, fetchOfferedFilters } from '../api/filterOptions';
import { sendSwipeEvents } from '../api/swipeEventsRecord';

const rateLimited = () =>
  new CombinedGraphQLErrors({
    errors: [{ message: 'Too many', extensions: { code: 'rate_limited', extra: { retry_after: 30 } } }],
  });

function clientThatFails(error: unknown) {
  return {
    mutate: jest.fn(() => Promise.reject(error)),
    query: jest.fn(() => Promise.reject(error)),
  } as unknown as ApolloClient;
}

describe('feed API', () => {
  it("gives the swipe queue Core's code and retry_after, not Apollo's error", async () => {
    const failure = await sendSwipeEvents(clientThatFails(rateLimited()), []).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AppError);
    expect((failure as AppError).code).toBe('rate_limited');
    expect((failure as AppError).retryAfterMs).toBe(30_000);
  });

  it('tells the deck a failed feed was offline', async () => {
    const failure = await fetchSlate(clientThatFails(new TypeError('Network request failed')), {
      gender: 'WOMEN',
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AppError);
    expect((failure as AppError).kind).toBe('network');
  });

  it('asks for a new slate every time, never from the cache', async () => {
    const query = jest.fn(() => Promise.resolve({ data: { feed: { slateId: 's', products: [] } } }));
    await fetchSlate({ query } as unknown as ApolloClient, { gender: 'MEN' });
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ fetchPolicy: 'no-cache', variables: { input: { gender: 'MEN' } } }),
    );
  });

  it('sends the whole FeedInput the deck was given, filters and all', async () => {
    const query = jest.fn(() => Promise.resolve({ data: { feed: { slateId: 's', products: [] } } }));
    await fetchSlate({ query } as unknown as ApolloClient, { gender: 'MEN', categories: ['kurtas'] });
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ variables: { input: { gender: 'MEN', categories: ['kurtas'] } } }),
    );
  });

  it("asks for each card's rating and size chart, and hands them to the deck as Core sent them", async () => {
    const rated = {
      id: 'a',
      title: 'Kurta',
      rating: { average: 4.6, count: 4000 },
      sizeChart: {
        sizeGroup: 'bottoms',
        unit: 'cm',
        columns: ['waist', 'hip', 'inseam', 'length'],
        rows: [
          { size: 'S', values: [71, 96.5, 76, 101] },
          { size: 'M', values: [76, 101.5, 76, null] },
        ],
        photoUrl: 'https://img.example/chart.png',
      },
    };
    // Under 3 approved reviews Core has no rating, and a scraped piece has no size chart.
    const bare = { id: 'b', title: 'Dupatta', rating: null, sizeChart: null };
    const query = jest.fn((_options: { query: DocumentNode }) =>
      Promise.resolve({ data: { feed: { slateId: 's', products: [rated, bare] } } }),
    );

    const slate = await fetchSlate({ query } as unknown as ApolloClient, { gender: 'WOMEN' });

    expect(slate.products).toEqual([rated, bare]);
    // Every object also asks for __typename (codegen adds it): left out here to read the fields.
    const asked = print(query.mock.calls[0]![0].query).replace(/\s+/g, ' ').replaceAll('__typename ', '');
    expect(asked).toContain('rating { average count }');
    expect(asked).toContain('sizeChart { sizeGroup unit columns rows { size values } photoUrl }');
  });
});

describe('what a collection offers, for a pick in the top bar', () => {
  const options = {
    priceRange: { minPaise: 30_000, maxPaise: 400_000 },
    categories: [{ slug: 'kurtas', name: 'Kurtas', count: 3 }],
    colors: ['BLACK'],
    materials: [{ name: 'cotton', count: 2 }],
  };
  const stores = [
    { kind: 'LABEL', vendorId: null, brand: 'Zara', name: 'Zara', city: null, logoUrl: null, previewImages: [] },
    { kind: 'LOCAL', vendorId: 'v1', brand: null, name: 'Bulbul', city: 'Ahmedabad', logoUrl: null, previewImages: [] },
    { kind: 'LOCAL', vendorId: null, brand: null, name: 'No vendor', city: null, logoUrl: null, previewImages: [] },
  ];
  function core() {
    return jest.fn((asked: { query: DocumentNode }) =>
      Promise.resolve({
        data: asked.query === FEED_FILTER_OPTIONS ? { feedFilterOptions: options } : { stores },
      }),
    );
  }

  it("asks for the collection's options from the cache first, as Filters does, and no brands when none is picked", async () => {
    const query = core();
    const offered = await fetchOfferedFilters({ query } as unknown as ApolloClient, {
      ...DEFAULT_FILTERS,
      gender: 'MEN',
      categories: ['sarees'],
    });

    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ query: FEED_FILTER_OPTIONS, variables: { gender: 'MEN' }, fetchPolicy: 'cache-first' }),
    );
    expect(offered).toEqual({
      priceRange: options.priceRange,
      categories: ['kurtas'],
      fabrics: ['cotton'],
      colors: ['BLACK'],
      brands: [],
      vendorIds: [],
    });
  });

  it('asks for the brands too, never from the cache, when a brand or store is picked', async () => {
    const query = core();
    const offered = await fetchOfferedFilters({ query } as unknown as ApolloClient, {
      ...DEFAULT_FILTERS,
      vendorIds: ['v9'],
    });

    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ query: FILTER_BRANDS, variables: { gender: 'WOMEN' }, fetchPolicy: 'no-cache' }),
    );
    expect(offered).toMatchObject({ brands: ['Zara'], vendorIds: ['v1'] });
  });

  it('tells the caller a failure was offline', async () => {
    const failure = await fetchOfferedFilters(clientThatFails(new TypeError('Network request failed')), {
      ...DEFAULT_FILTERS,
      categories: ['kurtas'],
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AppError);
    expect((failure as AppError).kind).toBe('network');
  });
});
