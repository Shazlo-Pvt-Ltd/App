import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';

export const CART_ADD = graphql(`
  mutation CartAdd($variantId: UUID!, $quantity: Int!) {
    cartAdd(variantId: $variantId, quantity: $quantity) {
      subtotalPaise
    }
  }
`);

/**
 * Adds one of this size to the bag. Never resent after an unknown outcome, because Core adds to
 * the quantity (operationPolicies: CartAdd). Failures are rethrown as AppError for their code.
 */
export async function addToBag(client: ApolloClient, variantId: string): Promise<void> {
  await client.mutate({ mutation: CART_ADD, variables: { variantId, quantity: 1 } }).catch((error: unknown) => {
    throw toAppError(error);
  });
}
