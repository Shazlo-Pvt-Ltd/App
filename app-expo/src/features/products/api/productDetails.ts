import { useQuery } from '@apollo/client/react';

import { graphql } from '../../../infrastructure/graphql/gql';

export const PRODUCT_DETAILS = graphql(`
  query ProductDetails($id: UUID!) {
    product(id: $id) {
      id
      description
      fabric
      returnable
      returnWindowDays
    }
  }
`);

export interface ProductDetails {
  description: string | null;
  fabric: string | null;
  returnable: boolean;
  returnWindowDays: number;
}

export type ProductDetailsState =
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void }
  /** Core answered null: the product is unknown, hidden, or its store is blocked. */
  | { kind: 'gone' }
  | { kind: 'ready'; details: ProductDetails };

/**
 * What the back of a card shows beyond the front. `cache-and-network` (architecture section 8):
 * a product opened again shows at once and is checked again on the network.
 */
export function useProductDetails(productId: string): ProductDetailsState {
  const { data, error, refetch } = useQuery(PRODUCT_DETAILS, {
    variables: { id: productId },
    fetchPolicy: 'cache-and-network',
  });
  if (data?.product === null) return { kind: 'gone' };
  if (data?.product) {
    const { description, fabric, returnable, returnWindowDays } = data.product;
    return {
      kind: 'ready',
      details: { description: description ?? null, fabric: fabric ?? null, returnable, returnWindowDays },
    };
  }
  if (error) return { kind: 'failed', retry: () => void refetch().catch(() => undefined) };
  return { kind: 'loading' };
}
