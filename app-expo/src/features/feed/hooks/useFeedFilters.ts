import { useLayoutEffect, useSyncExternalStore } from 'react';

import { useSessionState } from '../../../session/SessionProvider';
import type { FeedGender } from '../api/feed';
import { deviceCollectionMemory, type CollectionMemory } from '../deck/collectionMemory';
import { DEFAULT_FILTERS, type FeedCollection, type FeedFilters } from '../domain/filters';

/** The filters every deck asks for (Discover, a store's deck), and whose they are. */
export interface FeedFiltersState {
  /** The person they belong to; null while no one has been signed in since launch. */
  uid: string | null;
  filters: FeedFilters;
  /**
   * The person picked the collection (now or on an earlier launch) or Me.gender set it: Me.gender
   * no longer moves it.
   */
  settled: boolean;
}

export interface FeedFiltersStore {
  getSnapshot(): FeedFiltersState;
  subscribe(listener: () => void): () => void;
  /**
   * The state this person arrives with, changing nothing: their remembered collection, or a pick
   * made before anyone was signed in on this launch, or WOMEN until Me.gender answers. The same
   * object until something changes, and bindIdentity takes that very object.
   */
  peek(uid: string): FeedFiltersState;
  /** Someone is signed in: another person starts on what peek gives; the same person keeps it all. */
  bindIdentity(uid: string | null): void;
  /** Filters' Show results. A new collection counts as picked. */
  setFilters(next: FeedFilters): void;
  /** The person picks a collection (the top bar, or Show in Filters). */
  chooseGender(gender: FeedCollection): void;
  /** Me.gender for this person: sets the collection only while it is theirs and nothing is settled. */
  seedGender(uid: string, gender: FeedGender): void;
}

const UNSETTLED: FeedFiltersState = { uid: null, filters: DEFAULT_FILTERS, settled: false };

/**
 * One FeedFilters shared by Discover, Filters and a store's deck (S-10, S-16, S-39). The collection
 * settled on is remembered per person on this phone, so the next launch opens on it before Core is
 * asked anything. Price, category, fabric, colour and brand picks are kept in memory only: they last
 * until the app is closed or someone else signs in.
 */
export function createFeedFiltersStore(memory: CollectionMemory = deviceCollectionMemory): FeedFiltersStore {
  let state = UNSETTLED;
  const listeners = new Set<() => void>();
  /** The last peek, for the state it was computed from. */
  let peeked: { uid: string; from: FeedFiltersState; arriving: FeedFiltersState } | null = null;

  function set(next: FeedFiltersState): void {
    if (next === state) return;
    state = next;
    // A settled collection is remembered for its person, for the next launch.
    if (state.uid !== null && state.settled) memory.write(state.uid, state.filters.gender);
    listeners.forEach((listener) => listener());
  }

  function arriving(uid: string): FeedFiltersState {
    const remembered = memory.read(uid);
    if (remembered) return { uid, filters: { ...DEFAULT_FILTERS, gender: remembered }, settled: true };
    // Picked before anyone was signed in on this launch: the pick is theirs.
    if (state.uid === null && state.settled) return { ...state, uid };
    return { uid, filters: DEFAULT_FILTERS, settled: false };
  }

  function peek(uid: string): FeedFiltersState {
    if (uid === state.uid) return state;
    if (peeked?.uid !== uid || peeked.from !== state) peeked = { uid, from: state, arriving: arriving(uid) };
    return peeked.arriving;
  }

  return {
    getSnapshot: () => state,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    peek,

    bindIdentity(uid) {
      // Leaving, and the start of a fresh guest, pass through no uid: nothing to reset there.
      if (uid === null || uid === state.uid) return;
      set(peek(uid));
    },

    setFilters(next) {
      if (next === state.filters) return;
      set({ ...state, filters: next, settled: state.settled || next.gender !== state.filters.gender });
    },

    chooseGender(gender) {
      if (state.settled && state.filters.gender === gender) return;
      set({ ...state, filters: { ...state.filters, gender }, settled: true });
    },

    seedGender(uid, gender) {
      // Not over a pick made meanwhile, nor for someone who has since left.
      if (state.uid !== uid || state.settled) return;
      set({ ...state, filters: { ...state.filters, gender }, settled: true });
    },
  };
}

/** This app's one store, over the device's collection memory. */
export const feedFiltersStore = createFeedFiltersStore();

/**
 * The shared filters for the person signed in now. Someone else signed in gets their own state from
 * this very render, so a deck is never created or asked with the previous person's input; the store
 * is bound to them before the screen paints.
 */
export function useFeedFilters(store: FeedFiltersStore = feedFiltersStore) {
  const session = useSessionState();
  const uid = 'uid' in session ? session.uid : null;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const current = uid !== null && uid !== snapshot.uid ? store.peek(uid) : snapshot;
  useLayoutEffect(() => store.bindIdentity(uid), [store, uid]);
  return { uid: current.uid, filters: current.filters, settled: current.settled, store };
}
