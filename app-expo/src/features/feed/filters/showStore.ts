import type { FeedGender } from '../api/feed';
import { NO_FILTERS, type StorePick } from '../domain/filters';
import { discoverCollection } from './discoverCollection';
import { feedFilters } from './feedFilterStore';

/** A store as the Stores tab lists it (Core's `StoreCard`). */
export interface StoreToShow {
  kind: 'LOCAL' | 'LABEL';
  vendorId?: string | null;
  brand?: string | null;
  name: string;
  /** The collections it has something in. */
  genders: readonly string[];
}

function pickOf(store: StoreToShow): StorePick | null {
  if (store.kind === 'LOCAL')
    return store.vendorId ? { kind: 'LOCAL', vendorId: store.vendorId, name: store.name } : null;
  return store.brand ? { kind: 'LABEL', brand: store.brand, name: store.name } : null;
}

/**
 * Discover with one store alone (P5 decision D2): its collection's other filters are cleared and
 * the Stores chip names the store. A store in both collections opens in the one Discover shows; a
 * store in one only switches Discover to it. The other collection's filters stay (decision D3).
 * False, and nothing changed, for a store without the id the feed filters by.
 */
export function showStore(store: StoreToShow): boolean {
  const pick = pickOf(store);
  if (!pick) return false;
  const sells = store.genders.filter((gender): gender is FeedGender => gender === 'WOMEN' || gender === 'MEN');
  const current = discoverCollection.get();
  const gender = sells.length === 0 || sells.includes(current) ? current : (sells[0] ?? current);
  feedFilters.set(gender, { ...NO_FILTERS, stores: [pick] });
  discoverCollection.set(gender);
  return true;
}
