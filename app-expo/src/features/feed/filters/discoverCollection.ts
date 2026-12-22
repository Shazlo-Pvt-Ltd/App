import type { FeedGender } from '../api/feed';

export interface CollectionStore {
  get(): FeedGender;
  set(gender: FeedGender): void;
  subscribe(listener: () => void): () => void;
}

/**
 * Which collection Discover shows, WOMAN or MAN. Outside the screen so the Stores tab can open a
 * store in the collection it sells in (P5 decision D2). Kept while the app runs; each launch starts
 * on WOMAN, as before.
 */
export function createCollectionStore(): CollectionStore {
  const listeners = new Set<() => void>();
  let current: FeedGender = 'WOMEN';
  return {
    get: () => current,
    set(gender) {
      if (gender === current) return;
      current = gender;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The collection Discover shows. */
export const discoverCollection: CollectionStore = createCollectionStore();
