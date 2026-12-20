import { useSyncExternalStore } from 'react';

import type { FeedGender } from '../api/feed';
import type { FeedFilters } from '../domain/filters';
import { feedFilters } from '../filters/feedFilterStore';

/** The collection's filters, kept on the phone; changes when they are set or cleared. */
export function useFeedFilters(gender: FeedGender): FeedFilters {
  return useSyncExternalStore(feedFilters.subscribe, () => feedFilters.get(gender));
}
