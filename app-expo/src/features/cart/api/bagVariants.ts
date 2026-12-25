import { useQuery } from '@apollo/client/react';
import { useMemo } from 'react';

import { useFragment } from '../../../infrastructure/graphql/gql';
import { useSessionState } from '../../../session/SessionProvider';
import { BAG, BAG_CART } from './bag';

const NONE: ReadonlySet<string> = new Set();

/**
 * The sizes in the bag of the person signed in now, as variant ids. The bag holds one line per
 * size, so screens use it to stop adding a size that is already there. `cache-first`: the bag the
 * badge already read, which every cart operation replaces. Empty for a guest, who has no bag and
 * is not asked for one, and until the bag loads.
 */
export function useBagVariantIds(): ReadonlySet<string> {
  const isCustomer = useSessionState().status === 'customer';
  const { data } = useQuery(BAG, { skip: !isCustomer, fetchPolicy: 'cache-first' });
  const bag = useFragment(BAG_CART, data?.cart);
  const lines = isCustomer ? bag?.lines : undefined;
  return useMemo(() => (lines ? new Set(lines.map((line) => line.variant.id)) : NONE), [lines]);
}

/**
 * The sizes and how many of each in the bag of the person signed in, for the checkout review to tell
 * whether an older quote is still for this bag. Null until the bag is read.
 */
export function useBagPieces(): readonly { variantId: string; quantity: number }[] | null {
  const { data } = useQuery(BAG, { fetchPolicy: 'cache-first' });
  const bag = useFragment(BAG_CART, data?.cart);
  return useMemo(
    () => (bag ? bag.lines.map((line) => ({ variantId: line.variant.id, quantity: line.quantity })) : null),
    [bag],
  );
}
