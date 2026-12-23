/**
 * Device-wide preferences in one named, unencrypted MMKV instance (architecture section 7):
 * which one-time screens this device has seen, legacy cleanup state, the hash that picks the
 * current user database, the WOMEN / MEN collection Discover last showed, and the Appearance choice
 * (Light, Dark or System).
 *
 * The file is not encrypted, so it may hold only the keys listed here. None of them is personal
 * data, save that the last Discover collection can follow the gender a person gave, so it is
 * removed whenever they leave. Writing any other key is impossible through this module's types, and
 * `__tests__/prefs.test.ts` pins the exact list, so adding a key means changing that test too.
 */
import { createMMKV, type MMKV } from 'react-native-mmkv';

/** A named instance, so it never mixes with the legacy app's default MMKV instance. */
const PREFS_INSTANCE_ID = 'shazlo.prefs';

export const PREF_KEYS = {
  /** The person finished onboarding on this device (or did the legacy tutorial). */
  onboardingDone: 'onboarding.done',
  /**
   * The four-swipe lesson (S-02 to S-05) was finished or skipped on this device. It runs once
   * per device, so after signing out Welcome's Start swiping goes straight to Discover.
   */
  swipeLessonDone: 'onboarding.swipeLessonDone',
  /** The live app's leftover data has been removed (section 13). */
  legacyCleanupDone: 'legacy.cleanupDone',
  /** Legacy data was found at cleanup, so the one-time notice is still owed. */
  legacyNoticePending: 'legacy.noticePending',
  /** sha256 of the uid whose database is current; never the uid itself. */
  currentUidHash: 'session.currentUidHash',
  /**
   * The collection (WOMEN or MEN) Discover last settled on, so it opens there before Core answers.
   * A UI preference, tagged with a short hash of the person's uid (never the uid itself) so the next
   * person on the phone does not inherit it. The feed feature writes and reads its format. As it can
   * follow the gender the person gave, it is removed whenever they leave (sign-out, revoked, deleted).
   */
  deckCollection: 'deck.collection',
  /**
   * Light, Dark or System, chosen in Profile. A device setting, not personal data, so it stays after
   * sign-out (decision D2).
   */
  appearance: 'appearance.colorScheme',
} as const;

type BooleanPref =
  | typeof PREF_KEYS.onboardingDone
  | typeof PREF_KEYS.swipeLessonDone
  | typeof PREF_KEYS.legacyCleanupDone
  | typeof PREF_KEYS.legacyNoticePending;
type StringPref = typeof PREF_KEYS.currentUidHash | typeof PREF_KEYS.deckCollection | typeof PREF_KEYS.appearance;

export interface Prefs {
  getBoolean(key: BooleanPref): boolean;
  setBoolean(key: BooleanPref, value: boolean): void;
  getString(key: StringPref): string | undefined;
  setString(key: StringPref, value: string): void;
  remove(key: BooleanPref | StringPref): void;
}

/** Wraps an MMKV instance; split out so tests can pass a fake store. */
export function prefsOver(store: Pick<MMKV, 'getBoolean' | 'getString' | 'set' | 'remove'>): Prefs {
  return {
    getBoolean: (key) => store.getBoolean(key) ?? false,
    setBoolean: (key, value) => store.set(key, value),
    getString: (key) => store.getString(key),
    setString: (key, value) => store.set(key, value),
    remove: (key) => {
      store.remove(key);
    },
  };
}

export function openPrefs(): Prefs {
  return prefsOver(createMMKV({ id: PREFS_INSTANCE_ID }));
}
