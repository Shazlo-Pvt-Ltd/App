import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { FeedQuery } from '../../../infrastructure/graphql/gql/graphql';
import type { Slate } from '../domain/deck';
import type { FeedInputValue } from '../domain/filters';

/**
 * One slate of cards. Core leaves `rating` null under 3 approved reviews and `sizeChart` null for
 * scraped pieces, so the card hides either one then.
 */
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
        rating {
          average
          count
        }
        sizeChart {
          sizeGroup
          unit
          columns
          rows {
            size
            values
          }
          photoUrl
        }
      }
    }
  }
`);

export type FeedProduct = FeedQuery['feed']['products'][number];

/** The two collections Me.gender can open Discover on; All is only ever picked by the person. */
export type FeedGender = 'WOMEN' | 'MEN';

/**
 * One slate from Core for the whole FeedInput (collection, filters and store). Never cached: each
 * call is a new slate, and an old one must not come back. Failures are rethrown as AppError, so the
 * deck can tell offline from a refusal.
 */
export async function fetchSlate(client: ApolloClient, input: FeedInputValue): Promise<Slate<FeedProduct>> {
  const { data } = await client
    .query({ query: FEED, variables: { input }, fetchPolicy: 'no-cache' })
    .catch((error: unknown) => {
      throw toAppError(error);
    });
  if (!data) throw new Error('feed returned no data');
  return { slateId: data.feed.slateId, products: data.feed.products };
}
