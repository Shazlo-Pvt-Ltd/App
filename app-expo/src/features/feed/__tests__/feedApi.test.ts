import type { ApolloClient } from '@apollo/client';
import { CombinedGraphQLErrors } from '@apollo/client/errors';

import { AppError } from '../../../infrastructure/graphql/errors';
import { fetchSlate } from '../api/feed';
import { NO_FILTERS } from '../domain/filters';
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
      filters: NO_FILTERS,
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AppError);
    expect((failure as AppError).kind).toBe('network');
  });

  it('asks for a new slate every time, never from the cache', async () => {
    const query = jest.fn(() => Promise.resolve({ data: { feed: { slateId: 's', products: [] } } }));
    await fetchSlate({ query } as unknown as ApolloClient, { gender: 'MEN', filters: NO_FILTERS });
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ fetchPolicy: 'no-cache', variables: { input: { gender: 'MEN' } } }),
    );
  });

  it('asks for the filters that are on, with the collection (P5)', async () => {
    const query = jest.fn(() => Promise.resolve({ data: { feed: { slateId: 's', products: [] } } }));
    await fetchSlate({ query } as unknown as ApolloClient, {
      gender: 'WOMEN',
      filters: { ...NO_FILTERS, maxPricePaise: 300_000, colors: ['BLUE'] },
    });
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({
        variables: { input: { gender: 'WOMEN', maxPricePaise: 300_000, colors: ['BLUE'] } },
      }),
    );
  });
});
