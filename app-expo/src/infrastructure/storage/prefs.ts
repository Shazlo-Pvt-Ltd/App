/**
 * Device-wide preferences in one named, unencrypted MMKV instance (architecture section 7).
 *
 * The file is not encrypted, so it may hold only the keys listed here, none of which is
 * personal data. Writing any other key is impossible through this module's types, and
 * `prefs.test.ts` keeps the list honest.
 */
import { createMMKV, type MMKV } from 'react-native-mmkv';

/** A named instance, so it never mixes with the legacy app's default MMKV instance. */
const PREFS_INSTANCE_ID = 'shazlo.prefs';

export const PREF_KEYS = {
  /** The person finished onboarding on this device (or did the legacy tutorial). */
  onboardingDone: 'onboarding.done',
  /** The live app's leftover data has been removed (section 13). */
  legacyCleanupDone: 'legacy.cleanupDone',
  /** Legacy data was found at cleanup, so the one-time notice is still owed. */
  legacyNoticePending: 'legacy.noticePending',
  /** sha256 of the uid whose database is current; never the uid itself. */
  currentUidHash: 'session.currentUidHash',
} as const;

type BooleanPref =
  typeof PREF_KEYS.onboardingDone | typeof PREF_KEYS.legacyCleanupDone | typeof PREF_KEYS.legacyNoticePending;
type StringPref = typeof PREF_KEYS.currentUidHash;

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
