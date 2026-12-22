import { useQuery } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { StoresListQuery } from '../../../infrastructure/graphql/gql/graphql';

/**
 * The Stores tab (design screen "Stores"): local stores and big labels with something to swipe,
 * both collections, by name. `previewImages` are the newest two pieces' first photos.
 */
export const STORES_LIST = graphql(`
  query StoresList($search: String!) {
    stores(search: $search) {
      kind
      vendorId
      brand
      name
      city
      logoUrl
      genders
      previewImages
    }
  }
`);

/** Core's limit on a store search (shazlo/feed/graphql.py MAX_STORE_SEARCH). */
export const STORE_SEARCH_MAX = 80;

export type StoreListItem = StoresListQuery['stores'][number];

export type StoresState =
  | { kind: 'loading' }
  | { kind: 'failed'; offline: boolean; retry: () => void }
  | { kind: 'ready'; stores: readonly StoreListItem[] };

/** The stores matching `search`; while a new search is asked, the last list stays. */
export function useStores(search: string): StoresState {
  const { data, previousData, error, refetch } = useQuery(STORES_LIST, {
    variables: { search: search.trim().slice(0, STORE_SEARCH_MAX) },
    fetchPolicy: 'cache-and-network',
  });
  const retry = useCallback(() => void refetch().catch(() => undefined), [refetch]);
  const shown = data ?? previousData;
  if (shown) return { kind: 'ready', stores: shown.stores };
  if (error) return { kind: 'failed', offline: (toAppError(error) as Partial<AppError>).kind === 'network', retry };
  return { kind: 'loading' };
}
