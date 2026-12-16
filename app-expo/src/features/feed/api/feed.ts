import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { FeedQuery } from '../../../infrastructure/graphql/gql/graphql';
import type { Slate } from '../domain/deck';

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

/**
 * One slate from Core. Never cached: each call is a new slate, and an old one must not come back.
 * Failures are rethrown as AppError, so the deck can tell offline from a refusal.
 */
export async function fetchSlate(client: ApolloClient, gender: FeedGender): Promise<Slate<FeedProduct>> {
  const { data } = await client
    .query({ query: FEED, variables: { input: { gender } }, fetchPolicy: 'no-cache' })
    .catch((error: unknown) => {
      throw toAppError(error);
    });
  if (!data) throw new Error('feed returned no data');
  return { slateId: data.feed.slateId, products: data.feed.products };
}
