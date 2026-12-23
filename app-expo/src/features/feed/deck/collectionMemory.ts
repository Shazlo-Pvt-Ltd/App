/**
 * Where Discover remembers the collection (WOMEN, MEN or ALL) a person last settled on, so they open
 * on it at once on the next launch, instead of on WOMEN until Core's Me.gender answers.
 *
 * One slot in the device prefs holds the last person's collection, tagged with a short hash of
 * their uid. The uid itself is never stored (prefs hold no personal data, architecture section 7);
 * the tag only tells this person from the next one on the phone, who starts afresh.
 */
import { openPrefs, PREF_KEYS, type Prefs } from '../../../infrastructure/storage/prefs';
import type { FeedCollection } from '../domain/filters';

export interface CollectionMemory {
  /** The collection this person last settled on on this phone; null when none is known. */
  read(uid: string): FeedCollection | null;
  /** Remembers it for this person, in place of whoever was remembered before. */
  write(uid: string, collection: FeedCollection): void;
  /** Removes the slot when it is this person's (their account is gone); another person's stays. */
  forget(uid: string): void;
}

/** A string slot: the prefs key on a phone, a variable in tests. */
export interface CollectionSlot {
  get(): string | undefined;
  set(value: string): void;
  remove(): void;
}

/**
 * How each collection is spelled in the slot. WOMEN and MEN keep the spellings of the first build
 * that remembered them, so a slot it wrote still reads.
 */
const STORED: Readonly<Record<FeedCollection, string>> = { WOMEN: 'woman', MEN: 'man', ALL: 'all' };
const COLLECTIONS = Object.keys(STORED) as FeedCollection[];

/** FNV-1a over the uid, 32 bits as 8 hex digits: tells two people apart without storing either uid. */
export function uidTag(uid: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < uid.length; index += 1) {
    hash ^= uid.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** The memory over one slot, stored as `<uid tag>:<collection>`. Anything else reads as unknown. */
export function collectionMemoryOver(slot: CollectionSlot): CollectionMemory {
  return {
    read(uid) {
      const parts = (slot.get() ?? '').split(':');
      if (parts.length !== 2 || parts[0] !== uidTag(uid)) return null;
      return COLLECTIONS.find((each) => STORED[each] === parts[1]) ?? null;
    },
    write(uid, collection) {
      const value = `${uidTag(uid)}:${STORED[collection]}`;
      if (slot.get() !== value) slot.set(value);
    },
    forget(uid) {
      const stored = slot.get();
      if (stored !== undefined && stored.split(':')[0] === uidTag(uid)) slot.remove();
    },
  };
}

let prefs: Prefs | null = null;
const devicePrefs = (): Prefs => (prefs ??= openPrefs());

/** This phone's memory, in the device prefs (opened on first use). The feed's filters store uses it. */
export const deviceCollectionMemory: CollectionMemory = collectionMemoryOver({
  get: () => devicePrefs().getString(PREF_KEYS.deckCollection),
  set: (value) => devicePrefs().setString(PREF_KEYS.deckCollection, value),
  remove: () => devicePrefs().remove(PREF_KEYS.deckCollection),
});
