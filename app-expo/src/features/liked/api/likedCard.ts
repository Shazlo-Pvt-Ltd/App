import { useQuery } from '@apollo/client/react';

import { graphql } from '../../../infrastructure/graphql/gql';
import type { LikedCardQuery } from '../../../infrastructure/graphql/gql/graphql';

export const LIKED_CARD = graphql(`
  query LikedCard($id: UUID!) {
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

export type LikedCardProduct = NonNullable<LikedCardQuery['product']>;

export type LikedCardState =
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void }
  /** Core answered null: the product is unknown, hidden, or its store is blocked. */
  | { kind: 'gone' }
  | { kind: 'ready'; product: LikedCardProduct };

/**
 * One liked piece for its card. `cache-and-network` (architecture section 8): it shows at once
 * from the Liked list, and its price and sizes are checked again on the network.
 */
export function useLikedCard(productId: string): LikedCardState {
  const { data, error, refetch } = useQuery(LIKED_CARD, {
    variables: { id: productId },
    fetchPolicy: 'cache-and-network',
  });
  if (data?.product === null) return { kind: 'gone' };
  if (data?.product) return { kind: 'ready', product: data.product };
  if (error) return { kind: 'failed', retry: () => void refetch().catch(() => undefined) };
  return { kind: 'loading' };
}
