import type { ApolloClient } from '@apollo/client';
import { useApolloClient } from '@apollo/client/react';
import { useCallback } from 'react';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { logger } from '../../../infrastructure/monitoring/logger';
import { fetchOfferedFilters } from '../api/filterOptions';
import { isFiltered, reconcile } from '../domain/filters';
import type { FeedFiltersState, FeedFiltersStore } from './useFeedFilters';

/**
 * After the shared collection changed from what it was in `before`: the picks the new collection
 * does not offer are dropped (a category, fabric, colour, brand or store it does not have, a price
 * outside its range), so they cannot leave its deck empty. Once its options arrive, and only over
 * the very filters they were asked for, so a pick made meanwhile, or someone else signing in, wins.
 * Nothing is asked when the collection stayed or nothing is picked beyond it. Should the options
 * fail, the picks stay as they are, and Filters drops them when it is next opened.
 */
export function dropPicksNotOffered(client: ApolloClient, store: FeedFiltersStore, before: FeedFiltersState): void {
  const chosen = store.getSnapshot();
  if (chosen.filters.gender === before.filters.gender || !isFiltered(chosen.filters)) return;
  void fetchOfferedFilters(client, chosen.filters).then(
    (offered) => {
      if (store.getSnapshot() === chosen) store.setFilters(reconcile(chosen.filters, offered));
    },
    (error: unknown) => {
      logger.warn('Filter options failed', { code: (error as Partial<AppError>).code ?? 'unknown' });
    },
  );
}

/**
 * WOMEN or MEN, picked in a deck's top bar (S-10, S-39). The shared collection changes at once, and
 * the picks it does not offer are dropped (dropPicksNotOffered).
 */
export function usePickCollection(store: FeedFiltersStore): (collection: 'WOMEN' | 'MEN') => void {
  const client = useApolloClient();
  return useCallback(
    (collection: 'WOMEN' | 'MEN') => {
      const before = store.getSnapshot();
      store.chooseGender(collection);
      dropPicksNotOffered(client, store, before);
    },
    [client, store],
  );
}
