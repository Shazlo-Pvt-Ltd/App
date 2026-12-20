import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { FeedQuery } from '../../../infrastructure/graphql/gql/graphql';
import type { Slate } from '../domain/deck';
import { feedInputKey, toFeedInput, type FeedFilters } from '../domain/filters';

const FEED = graphql(`
  query Feed($input: FeedInput!) {
    feed(input: $input) {
      slateId
      products {
        id
        title
        brandName
        vendor {
          id
          name
        }
        images {
          url
          position
        }
        variants {
          id
          size
          pricePaise
          mrpPaise
          inStock
        }
        minPricePaise
        buyable
        externalUrl
        shareUrl
      }
    }
  }
`);

export type FeedProduct = FeedQuery['feed']['products'][number];

export type FeedGender = 'WOMEN' | 'MEN';

/** What the deck asks Core for: the collection, and the filters that are on. */
export interface DeckQuery {
  gender: FeedGender;
  filters: FeedFilters;
}

/** Whether two deck queries ask Core for the same, whatever order the choices were picked in. */
export function sameDeckQuery(a: DeckQuery, b: DeckQuery): boolean {
  return feedInputKey(toFeedInput(a.gender, a.filters)) === feedInputKey(toFeedInput(b.gender, b.filters));
}

/**
 * One slate from Core. Never cached: each call is a new slate, and an old one must not come back.
 * Failures are rethrown as AppError, so the deck can tell offline from a refusal.
 */
export async function fetchSlate(client: ApolloClient, query: DeckQuery): Promise<Slate<FeedProduct>> {
  const { data } = await client
    .query({
      query: FEED,
      variables: { input: toFeedInput(query.gender, query.filters) },
      fetchPolicy: 'no-cache',
    })
    .catch((error: unknown) => {
      throw toAppError(error);
    });
  if (!data) throw new Error('feed returned no data');
  return { slateId: data.feed.slateId, products: data.feed.products };
}
