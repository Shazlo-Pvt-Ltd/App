import { useApolloClient, useQuery } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql, useFragment } from '../../../infrastructure/graphql/gql';
import type { BagCartFragment } from '../../../infrastructure/graphql/gql/graphql';

/**
 * Everything the bag shows. Every cart operation asks for it, so Core's answer replaces the whole
 * bag in the cache (architecture section 8), including an add to bag from Discover.
 */
export const BAG_CART = graphql(`
  fragment BagCart on Cart {
    subtotalPaise
    lines {
      id
      quantity
      variant {
        id
        size
        pricePaise
        mrpPaise
        inStock
      }
      product {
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
        minPricePaise
        buyable
        externalUrl
      }
    }
  }
`);

export const BAG = graphql(`
  query Bag {
    cart {
      ...BagCart
    }
  }
`);

export const CART_SET_QUANTITY = graphql(`
  mutation CartSetQuantity($lineId: UUID!, $quantity: Int!) {
    cartSetQuantity(lineId: $lineId, quantity: $quantity) {
      ...BagCart
    }
  }
`);

export const CART_REMOVE = graphql(`
  mutation CartRemove($lineId: UUID!) {
    cartRemove(lineId: $lineId) {
      ...BagCart
    }
  }
`);

export type Bag = BagCartFragment;
export type BagLine = BagCartFragment['lines'][number];

export type BagState =
  { kind: 'loading' } | { kind: 'failed'; offline: boolean; retry: () => void } | { kind: 'ready'; bag: Bag };

/** The bag of the person signed in now. `cache-and-network`: shown at once, checked on the network. */
export function useBag(): { state: BagState; refresh: () => void } {
  const { data, error, refetch } = useQuery(BAG, { fetchPolicy: 'cache-and-network' });
  const bag = useFragment(BAG_CART, data?.cart);
  const refresh = useCallback(() => void refetch().catch(() => undefined), [refetch]);
  if (bag) return { refresh, state: { kind: 'ready', bag } };
  if (error) {
    const offline = (toAppError(error) as Partial<AppError>).kind === 'network';
    return { refresh, state: { kind: 'failed', offline, retry: refresh } };
  }
  return { refresh, state: { kind: 'loading' } };
}

/** How many pieces are in the bag, for the tab badge; null for a guest (no bag) or before it loads. */
export function useBagCount(isCustomer: boolean): number | null {
  const { data } = useQuery(BAG, { skip: !isCustomer, fetchPolicy: 'cache-first' });
  const bag = useFragment(BAG_CART, data?.cart);
  if (!isCustomer || !bag) return null;
  return bag.lines.reduce((count, line) => count + line.quantity, 0);
}

export interface BagChanges {
  /** Sets a line's quantity. Safe to repeat (absolute). Rejects with an AppError. */
  setQuantity(lineId: string, quantity: number): Promise<void>;
  /** Takes a line out of the bag. Safe to repeat. Rejects with an AppError. */
  remove(lineId: string): Promise<void>;
}

export function useBagChanges(): BagChanges {
  const client = useApolloClient();
  const setQuantity = useCallback(
    async (lineId: string, quantity: number) => {
      await client.mutate({ mutation: CART_SET_QUANTITY, variables: { lineId, quantity } }).catch(rethrow);
    },
    [client],
  );
  const remove = useCallback(
    async (lineId: string) => {
      await client.mutate({ mutation: CART_REMOVE, variables: { lineId } }).catch(rethrow);
    },
    [client],
  );
  return { setQuantity, remove };
}

function rethrow(error: unknown): never {
  throw toAppError(error);
}
