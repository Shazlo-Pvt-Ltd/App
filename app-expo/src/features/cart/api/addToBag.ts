import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql, useFragment as readFragment } from '../../../infrastructure/graphql/gql';
import { BAG, BAG_CART, type Bag, type BagLine } from './bag';

export const CART_ADD = graphql(`
  mutation CartAdd($variantId: UUID!, $quantity: Int!) {
    cartAdd(variantId: $variantId, quantity: $quantity) {
      ...BagCart
    }
  }
`);

/** How long an add with a lost answer waits for Core's bag before saying it could not be checked. */
const BAG_CHECK_MS = 3_000;

/**
 * The people whose bag on this phone may be missing a piece: an add's answer was lost, and Core's
 * bag could not be read since. Until it is, nothing is added on the word of the cached bag.
 */
const unsure = new WeakSet<ApolloClient>();

/** Core's bag, never the cached one; null when it cannot be read in time. */
async function bagFromCore(client: ApolloClient): Promise<Bag | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), BAG_CHECK_MS);
  });
  const read = client.query({ query: BAG, fetchPolicy: 'network-only' }).then(
    (answer) => readFragment(BAG_CART, answer.data?.cart) ?? null,
    () => null,
  );
  const bag = await Promise.race([read, late]);
  clearTimeout(timer);
  if (bag) unsure.delete(client);
  return bag;
}

const holding = (bag: Bag | null | undefined, variantId: string): BagLine | null =>
  bag?.lines.find((line) => line.variant.id === variantId) ?? null;

export type AddOutcome =
  /** Core's bag holds the size. */
  | { kind: 'added' }
  /** Core's bag does not hold it: refused, or never received. */
  | { kind: 'notAdded'; error: AppError }
  /** The answer was lost and Core's bag could not be read: it may have gone in. */
  | { kind: 'unknown'; error: AppError };

/**
 * Adds `quantity` of a size the bag does not hold yet (one, unless a bag line's size is being
 * changed). Never resent after an unknown outcome, because Core adds to the quantity of a line that
 * already holds the size (operationPolicies: CartAdd). When the answer is lost, Core's bag is read
 * instead, and says whether the size went in. Never rejects.
 */
export async function addToBag(client: ApolloClient, variantId: string, quantity = 1): Promise<AddOutcome> {
  try {
    await client.mutate({ mutation: CART_ADD, variables: { variantId, quantity } });
    return { kind: 'added' };
  } catch (caught) {
    const error = toAppError(caught);
    // Core refused, or the request never left the phone: nothing went in.
    if (error.kind === 'core' || error.kind === 'local') return { kind: 'notAdded', error };
    unsure.add(client);
    const bag = await bagFromCore(client);
    if (!bag) return { kind: 'unknown', error };
    return holding(bag, variantId) ? { kind: 'added' } : { kind: 'notAdded', error };
  }
}

/**
 * The bag line that already holds this size, or null. Reads the bag the badge keeps in the cache,
 * and asks Core only when it is not there. A bag that cannot be read holds nothing as far as this
 * goes: Core decides on the add itself. After an add whose answer was lost, only Core's own bag will
 * do, and `unread` says it could not be had: adding again could then make it two.
 */
export async function lineHolding(client: ApolloClient, variantId: string): Promise<BagLine | null | 'unread'> {
  if (unsure.has(client)) {
    const bag = await bagFromCore(client);
    return bag ? holding(bag, variantId) : 'unread';
  }
  const answer = await client.query({ query: BAG, fetchPolicy: 'cache-first' }).catch(() => null);
  return holding(readFragment(BAG_CART, answer?.data?.cart), variantId);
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
