import { useRouter } from 'expo-router';

import { useFeedFilters } from '../../features/feed';
import { StoresScreen } from '../../features/stores';

/**
 * Stores. It lists the stores of the collection Discover shows (one collection everywhere, decision
 * D6), and a store opens its deck inside the tabs.
 */
export default function StoresRoute() {
  const router = useRouter();
  const { filters } = useFeedFilters();
  return (
    <StoresScreen
      collection={filters.gender}
      onOpenStore={(store) =>
        router.push({ pathname: '/store', params: { kind: store.kind, id: store.id, name: store.name } })
      }
    />
  );
}
