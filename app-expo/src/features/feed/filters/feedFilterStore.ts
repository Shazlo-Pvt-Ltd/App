import { openPrefs, PREF_KEYS } from '../../../infrastructure/storage/prefs';
import type { FeedGender } from '../api/feed';
import { NO_FILTERS, readFilters, type FeedFilters } from '../domain/filters';

type FilterKey = typeof PREF_KEYS.feedFiltersWomen | typeof PREF_KEYS.feedFiltersMen;

/** The part of prefs the store needs; tests pass a fake. */
export interface FilterPrefs {
  getString(key: FilterKey): string | undefined;
  setString(key: FilterKey, value: string): void;
  remove(key: FilterKey): void;
}

export interface FeedFilterStore {
  /** The collection's filters; the same object until they change (for `useSyncExternalStore`). */
  get(gender: FeedGender): FeedFilters;
  set(gender: FeedGender, filters: FeedFilters): void;
  /** Forgets both collections' filters: called when a person leaves (sign-out, switch, deletion). */
  clearAll(): void;
  subscribe(listener: () => void): () => void;
}

const KEY_OF: Record<FeedGender, FilterKey> = {
  WOMEN: PREF_KEYS.feedFiltersWomen,
  MEN: PREF_KEYS.feedFiltersMen,
};

/**
 * Filters kept on the phone until cleared, one set per collection (P5 decisions D1 and D3).
 * Read back through `readFilters`, so a stored value Core would refuse is never sent.
 */
export function createFeedFilterStore(prefs: FilterPrefs): FeedFilterStore {
  const listeners = new Set<() => void>();
  const cache = new Map<FeedGender, FeedFilters>();

  function load(gender: FeedGender): FeedFilters {
    const stored = prefs.getString(KEY_OF[gender]);
    if (stored === undefined) return NO_FILTERS;
    try {
      return readFilters(JSON.parse(stored));
    } catch {
      return NO_FILTERS;
    }
  }

  function notify(): void {
    listeners.forEach((listener) => listener());
  }

  return {
    get(gender) {
      const cached = cache.get(gender);
      if (cached) return cached;
      const loaded = load(gender);
      cache.set(gender, loaded);
      return loaded;
    },

    set(gender, filters) {
      const kept = readFilters(filters);
      if (JSON.stringify(kept) === JSON.stringify(NO_FILTERS)) prefs.remove(KEY_OF[gender]);
      else prefs.setString(KEY_OF[gender], JSON.stringify(kept));
      cache.set(gender, kept);
      notify();
    },

    clearAll() {
      prefs.remove(PREF_KEYS.feedFiltersWomen);
      prefs.remove(PREF_KEYS.feedFiltersMen);
      cache.clear();
      notify();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The phone's feed filters. */
export const feedFilters: FeedFilterStore = createFeedFilterStore(openPrefs());
