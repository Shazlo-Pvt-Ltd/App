import { useQuery } from '@apollo/client/react';

import { graphql } from '../../../infrastructure/graphql/gql';
import type { BagCardQuery } from '../../../infrastructure/graphql/gql/graphql';

/** What the card of a bag line shows beyond the line: every photo, every size, the rating and the size chart. */
export const BAG_CARD = graphql(`
  query BagCard($id: UUID!) {
    product(id: $id) {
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
`);

export type BagCardProduct = NonNullable<BagCardQuery['product']>;

export type BagCardState =
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void }
  /** Core answered null: the product is unknown, hidden, or its store is blocked. */
  | { kind: 'gone' }
  | { kind: 'ready'; product: BagCardProduct };

/** A bag line's product for its card. `cache-and-network`: price and sizes checked again (section 8). */
export function useBagCard(productId: string): BagCardState {
  const { data, error, refetch } = useQuery(BAG_CARD, {
    variables: { id: productId },
    fetchPolicy: 'cache-and-network',
  });
  if (data?.product === null) return { kind: 'gone' };
  if (data?.product) return { kind: 'ready', product: data.product };
  if (error) return { kind: 'failed', retry: () => void refetch().catch(() => undefined) };
  return { kind: 'loading' };
}
