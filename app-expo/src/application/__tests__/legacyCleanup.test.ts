import { PREF_KEYS, prefsOver } from '../../infrastructure/storage/prefs';
import {
  LEGACY_ASYNC_STORAGE_KEYS,
  runLegacyCleanup,
  type LegacyAsyncStorage,
  type LegacyMmkv,
} from '../legacyCleanup';

// The native MMKV module cannot load in Jest (babel-jest hoists this above the imports);
// these tests use prefsOver with a memory store.
jest.mock('react-native-mmkv', () => ({ createMMKV: jest.fn() }));

function memoryStore() {
  const values = new Map<string, boolean | string | number>();
  return {
    values,
    getBoolean: (key: string) => values.get(key) as boolean | undefined,
    getString: (key: string) => values.get(key) as string | undefined,
    set: (key: string, value: boolean | string | number | ArrayBuffer) => {
      values.set(key, value as boolean | string | number);
    },
    remove: (key: string) => values.delete(key),
  };
}

function legacyAsync(initial: Record<string, string>): LegacyAsyncStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: async (key) => data.get(key) ?? null,
    getAllKeys: async () => [...data.keys()],
    multiRemove: async (keys) => {
      keys.forEach((key) => data.delete(key));
    },
  };
}

function legacyMmkv(keys: string[]): LegacyMmkv & { keys: Set<string> } {
  const set = new Set(keys);
  return { keys: set, getAllKeys: () => [...set], remove: (key) => set.delete(key) };
}

describe('runLegacyCleanup', () => {
  it('removes every legacy key, including the personal data in persist:root', async () => {
    const prefs = prefsOver(memoryStore());
    const storage = legacyAsync({
      'persist:root': '{"auth":"{\\"user\\":{\\"email\\":\\"a@b.c\\"}}"}',
      user_cart: '[]',
      FCMToken1: 'token',
      tutorialCompleted: 'true',
      unrelated: 'kept',
    });
    const mmkv = legacyMmkv(['seen_ids', 'other']);

    const result = await runLegacyCleanup(prefs, storage, mmkv);

    expect(result).toEqual({ ran: true, foundLegacyData: true });
    for (const key of LEGACY_ASYNC_STORAGE_KEYS) expect(storage.data.has(key)).toBe(false);
    expect(storage.data.get('unrelated')).toBe('kept');
    expect(mmkv.keys.has('seen_ids')).toBe(false);
    expect(mmkv.keys.has('other')).toBe(true);
  });

  it('skips the tutorial when the legacy app recorded it as completed', async () => {
    const prefs = prefsOver(memoryStore());
    await runLegacyCleanup(prefs, legacyAsync({ tutorialCompleted: 'true' }), legacyMmkv([]));
    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(true);
  });

  it('does not skip the tutorial when the legacy value is anything but "true"', async () => {
    const prefs = prefsOver(memoryStore());
    await runLegacyCleanup(prefs, legacyAsync({ tutorialCompleted: 'false' }), legacyMmkv([]));
    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(false);
  });

  it('owes the one-time notice only when legacy data was found', async () => {
    const fresh = prefsOver(memoryStore());
    await runLegacyCleanup(fresh, legacyAsync({}), legacyMmkv([]));
    expect(fresh.getBoolean(PREF_KEYS.legacyNoticePending)).toBe(false);

    const upgraded = prefsOver(memoryStore());
    await runLegacyCleanup(upgraded, legacyAsync({ user_cart: '[]' }), legacyMmkv([]));
    expect(upgraded.getBoolean(PREF_KEYS.legacyNoticePending)).toBe(true);
  });

  it('runs only once', async () => {
    const prefs = prefsOver(memoryStore());
    await runLegacyCleanup(prefs, legacyAsync({}), legacyMmkv([]));
    const storage = legacyAsync({ user_cart: '[]' });
    const second = await runLegacyCleanup(prefs, storage, legacyMmkv([]));
    expect(second.ran).toBe(false);
    expect(storage.data.has('user_cart')).toBe(true);
  });
});
