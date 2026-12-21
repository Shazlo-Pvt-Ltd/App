import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql, useFragment as readFragment } from '../../../infrastructure/graphql/gql';
import { BAG, BAG_CART, type BagLine } from './bag';

export const CART_ADD = graphql(`
  mutation CartAdd($variantId: UUID!, $quantity: Int!) {
    cartAdd(variantId: $variantId, quantity: $quantity) {
      ...BagCart
    }
  }
`);

/**
 * Adds `quantity` of this size to the bag (one, unless a bag line's size is being changed). Never
 * resent after an unknown outcome, because Core adds to the quantity of a line that already holds
 * the size (operationPolicies: CartAdd). Failures are rethrown as AppError for their code.
 */
export async function addToBag(client: ApolloClient, variantId: string, quantity = 1): Promise<void> {
  await client.mutate({ mutation: CART_ADD, variables: { variantId, quantity } }).catch((error: unknown) => {
    throw toAppError(error);
  });
}

/**
 * The bag line that already holds this size, or null. Reads the bag the badge keeps in the cache,
 * and asks Core only when it is not there. A bag that cannot be read holds nothing as far as this
 * goes: Core decides on the add itself.
 */
export async function lineHolding(client: ApolloClient, variantId: string): Promise<BagLine | null> {
  const answer = await client.query({ query: BAG, fetchPolicy: 'cache-first' }).catch(() => null);
  const bag = readFragment(BAG_CART, answer?.data?.cart);
  return bag?.lines.find((line) => line.variant.id === variantId) ?? null;
}

/** The message key (section `cart`) for an add Core refused or never received, by Core's code. */
export function addFailureKey(error: unknown): string {
  const failure = error as Partial<AppError> | null;
  if (failure?.kind === 'network') return 'cart.addOffline';
  switch (failure?.code) {
    case 'stock_unavailable':
      return 'cart.addSoldOut';
    case 'cart_full':
    case 'quantity_limit':
      return 'cart.addBagFull';
    case 'not_buyable':
    case 'cannot_add_to_cart':
      return 'cart.addNotBuyable';
    default:
      return 'cart.addFailed';
  }
}
