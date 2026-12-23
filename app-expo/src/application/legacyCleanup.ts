/**
 * Removes the live app's leftover local data the first time the new app starts on a device
 * (architecture section 13). The Play update installs over the legacy app's data directory,
 * which still holds personal data (redux-persist `persist:root`: name, email, phone).
 *
 * Only `tutorialCompleted` is read, so a returning person is not shown the tutorial again.
 * Nothing else from the legacy app is read into the new one.
 */
import { PREF_KEYS, type Prefs } from '../infrastructure/storage/prefs';

/** Keys found by the legacy audit (app/src: store/index.ts, CartUtility, NotificationService, tutorials). */
export const LEGACY_ASYNC_STORAGE_KEYS = [
  'persist:root',
  'user_cart',
  'FCMToken1',
  'FCMToken',
  'fcmToken',
  'tutorialCompleted',
  'tutorialSeen',
  'hasShownDynamicIsland',
] as const;

/** The legacy app used MMKV's default (unnamed) instance for these keys. */
export const LEGACY_MMKV_KEYS = ['seen_ids'] as const;

export interface LegacyAsyncStorage {
  getItem(key: string): Promise<string | null>;
  multiRemove(keys: readonly string[]): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
}

export interface LegacyMmkv {
  getAllKeys(): string[];
  remove(key: string): boolean;
}

export interface LegacyCleanupResult {
  ran: boolean;
  foundLegacyData: boolean;
}

export async function runLegacyCleanup(
  prefs: Prefs,
  asyncStorage: LegacyAsyncStorage,
  legacyMmkv: LegacyMmkv,
): Promise<LegacyCleanupResult> {
  if (prefs.getBoolean(PREF_KEYS.legacyCleanupDone)) {
    return { ran: false, foundLegacyData: false };
  }

  const presentKeys = new Set(await asyncStorage.getAllKeys());
  const asyncKeysToRemove = LEGACY_ASYNC_STORAGE_KEYS.filter((key) => presentKeys.has(key));
  const mmkvKeys = new Set(legacyMmkv.getAllKeys());
  const mmkvKeysToRemove = LEGACY_MMKV_KEYS.filter((key) => mmkvKeys.has(key));
  const foundLegacyData = asyncKeysToRemove.length > 0 || mmkvKeysToRemove.length > 0;

  if ((await asyncStorage.getItem('tutorialCompleted')) === 'true') {
    prefs.setBoolean(PREF_KEYS.onboardingDone, true);
  }
  if (asyncKeysToRemove.length > 0) {
    await asyncStorage.multiRemove(asyncKeysToRemove);
  }
  for (const key of mmkvKeysToRemove) {
    legacyMmkv.remove(key);
  }

  // Set last, so a crash midway runs the cleanup again next launch (it is safe to repeat).
  if (foundLegacyData) prefs.setBoolean(PREF_KEYS.legacyNoticePending, true);
  prefs.setBoolean(PREF_KEYS.legacyCleanupDone, true);
  return { ran: true, foundLegacyData };
}
