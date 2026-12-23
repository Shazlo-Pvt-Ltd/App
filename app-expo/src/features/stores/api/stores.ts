import { useQuery } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { StoresQuery } from '../../../infrastructure/graphql/gql/graphql';

/**
 * The Stores tab (S-38). Facts from Core (shazlo/feed/graphql.py stores, shazlo/catalog/selectors.py
 * stores_list):
 * - Sorted by name. `search` matches part of the name, ignoring case; "" lists every store.
 * - Only stores with something in the feed for that gender are listed (a unisex product counts for
 *   both), and `genders` says which collections a store has. A null gender lists every store.
 * - `previewImages` holds at most 2 photos.
 * - A LOCAL card carries `vendorId` and a LABEL card carries `brand`. To swipe one store, ask
 *   feed(input: { vendorIds: [vendorId] }) or feed(input: { brands: [brand] }); Core ORs the two
 *   lists (S-39).
 * - IsAuthenticated, so a guest may ask too. Rate limited with the feed: feed_user 60 a minute and
 *   feed_ip 600 a minute, and a query is retried up to four times, each counting. Debounce search.
 */
export const STORES = graphql(`
  query Stores($gender: ProductGender, $search: String!) {
    stores(gender: $gender, search: $search) {
      kind
      vendorId
      brand
      name
      genders
      previewImages
    }
  }
`);

export type StoreCardData = StoresQuery['stores'][number];

/** Core refuses a longer search with validation_error, extra.field 'search' (MAX_STORE_SEARCH). */
export const STORE_SEARCH_MAX = 80;

/**
 * Which collection's stores to list: the one Discover shows (decision D6). 'ALL' sends no gender, so
 * Core lists every store. The feed feature calls this FeedCollection; features never import each
 * other, so the stores feature declares its own.
 */
export type StoreCollection = 'WOMEN' | 'MEN' | 'ALL';

export interface StoresResult {
  /** 'ready' once Core (or the cache) has answered for this collection and search. */
  state: 'loading' | 'failed' | 'ready';
  /** The last ask found no network at all, rather than Core refusing or failing (rate_limited is not offline). */
  offline: boolean;
  /** Core's cards, sorted by name. Empty until ready. */
  stores: readonly StoreCardData[];
  /** Asks Core again. If that fails, the stores already shown stay. */
  refresh: () => void;
}

const NO_STORES: readonly StoreCardData[] = [];

/**
 * The stores of a collection whose names match `search` (sent as given: the caller trims and
 * debounces it). `cache-and-network`: a collection and search seen before shows at once while Core
 * is asked again, and a failed ask keeps what the cache had.
 */
export function useStores(collection: StoreCollection, search: string): StoresResult {
  const { data, error, refetch } = useQuery(STORES, {
    variables: { gender: collection === 'ALL' ? null : collection, search },
    fetchPolicy: 'cache-and-network',
  });
  const refresh = useCallback(() => void refetch().catch(() => undefined), [refetch]);
  const offline = error ? toAppError(error).kind === 'network' : false;
  if (data) return { state: 'ready', offline, stores: data.stores, refresh };
  if (error) return { state: 'failed', offline, stores: NO_STORES, refresh };
  return { state: 'loading', offline: false, stores: NO_STORES, refresh };
}
