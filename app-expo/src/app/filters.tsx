import { useLocalSearchParams, useRouter } from 'expo-router';

import { FILTER_SECTIONS, FiltersScreen } from '../features/feed';

/**
 * Filters (S-16), a sheet over the dimmed deck (options book A-SW-12 · 3), opened from Discover's
 * filters row or a store's deck. `section` opens it on that rail type, if it is one shown today (so
 * 'size' is refused while Core has no size filter); `scope=store` leaves Shops out, because a store's
 * deck is one store already. The X, a tap on the dimmed deck and Android Back close it unapplied.
 */
export default function FiltersRoute() {
  const router = useRouter();
  const { section, scope } = useLocalSearchParams<{ section?: string; scope?: string }>();
  const initialSection = FILTER_SECTIONS.find((each) => each === section);
  // The root layout keeps the tabs under every page, even one opened from a link. Should nothing be
  // there, down to Discover in the tabs: dismissTo, never replace with a tab's path from a root-stack
  // page, which would stack a second tab bar.
  const close = () => (router.canGoBack() ? router.back() : router.dismissTo('/'));
  return (
    <FiltersScreen initialSection={initialSection} hideBrand={scope === 'store'} onClose={close} onApplied={close} />
  );
}
