import { useQuery } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { FeedFilterOptionsQuery, FilterStoresQuery } from '../../../infrastructure/graphql/gql/graphql';
import type { FeedGender } from './feed';

/**
 * The Filters screen's choices for one collection (unisex pieces count for both). Core offers only
 * choices that lead somewhere in that collection; they do not narrow as other filters are picked.
 * Stores come from `stores` instead, which has big labels as well as local stores.
 */
export const FEED_FILTER_OPTIONS = graphql(`
  query FeedFilterOptions($gender: ProductGender) {
    feedFilterOptions(gender: $gender) {
      priceRange {
        minPaise
        maxPaise
      }
      categories {
        slug
        name
      }
      colors
      materials {
        name
      }
      cities
    }
  }
`);

/** The Stores tab's list: local stores and big labels with something in the collection, by name. */
export const FILTER_STORES = graphql(`
  query FilterStores($gender: ProductGender, $search: String!) {
    stores(gender: $gender, search: $search) {
      kind
      vendorId
      brand
      name
      city
    }
  }
`);

/** Core's limit on a store search (shazlo/feed/graphql.py MAX_STORE_SEARCH). */
export const STORE_SEARCH_MAX = 80;

export type FilterOptions = FeedFilterOptionsQuery['feedFilterOptions'];
export type FilterStore = FilterStoresQuery['stores'][number];

export type Loaded<T> =
  { kind: 'loading' } | { kind: 'failed'; offline: boolean; retry: () => void } | { kind: 'ready'; value: T };

function failed(error: unknown, retry: () => void): Loaded<never> {
  const offline = (toAppError(error) as Partial<AppError>).kind === 'network';
  return { kind: 'failed', offline, retry };
}

/** Asked each time the Filters screen opens: choices follow what Core holds now. */
export function useFilterOptions(gender: FeedGender): Loaded<FilterOptions> {
  const { data, error, refetch } = useQuery(FEED_FILTER_OPTIONS, {
    variables: { gender },
    fetchPolicy: 'cache-and-network',
  });
  const retry = useCallback(() => void refetch().catch(() => undefined), [refetch]);
  if (data) return { kind: 'ready', value: data.feedFilterOptions };
  if (error) return failed(error, retry);
  return { kind: 'loading' };
}

/** The stores matching `search`; while a new search is asked, the last list stays. */
export function useFilterStores(gender: FeedGender, search: string): Loaded<readonly FilterStore[]> {
  const { data, previousData, error, refetch } = useQuery(FILTER_STORES, {
    variables: { gender, search: search.trim().slice(0, STORE_SEARCH_MAX) },
    fetchPolicy: 'cache-and-network',
  });
  const retry = useCallback(() => void refetch().catch(() => undefined), [refetch]);
  const shown = data ?? previousData;
  if (shown) return { kind: 'ready', value: shown.stores };
  if (error) return failed(error, retry);
  return { kind: 'loading' };
}
