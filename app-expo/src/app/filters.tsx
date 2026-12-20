import { useLocalSearchParams, useRouter } from 'expo-router';

import { FILTER_TABS, FiltersScreen, feedFilters, type FeedGender, type FilterTab } from '../features/feed';

/** Filters for one collection, from Discover's filter row; Show results keeps them on the phone. */
export default function FiltersRoute() {
  const { gender, tab } = useLocalSearchParams<{ gender?: string; tab?: string }>();
  const router = useRouter();
  const chosen: FeedGender = gender === 'MEN' ? 'MEN' : 'WOMEN';
  const initialTab = FILTER_TABS.find((option) => option === tab) as FilterTab | undefined;
  // Opened straight from a link, there may be nothing underneath: Discover instead.
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <FiltersScreen
      gender={chosen}
      initial={feedFilters.get(chosen)}
      initialTab={initialTab}
      onApply={(filters) => {
        feedFilters.set(chosen, filters);
        close();
      }}
      onClose={close}
    />
  );
}
