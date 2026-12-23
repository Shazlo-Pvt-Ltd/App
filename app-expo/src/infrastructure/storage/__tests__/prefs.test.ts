import { PREF_KEYS, prefsOver } from '../prefs';

/** An in-memory stand-in for the MMKV instance, so each test starts from an empty store. */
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

describe('PREF_KEYS', () => {
  it('is exactly the allow-list of keys the unencrypted prefs file may hold', () => {
    // The file is not encrypted (architecture section 7). Adding a key here is a decision that
    // it holds no personal data, so a new key must be added to this list on purpose.
    expect(Object.values(PREF_KEYS).sort()).toEqual(
      [
        'appearance.colorScheme',
        'deck.collection',
        'legacy.cleanupDone',
        'legacy.noticePending',
        'onboarding.done',
        'onboarding.swipeLessonDone',
        'session.currentUidHash',
      ].sort(),
    );
  });
});

describe('prefsOver', () => {
  it('reads false for a flag that was never set', () => {
    const prefs = prefsOver(memoryStore());

    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(false);
    expect(prefs.getBoolean(PREF_KEYS.swipeLessonDone)).toBe(false);
  });

  it('round-trips a boolean under its own key', () => {
    const store = memoryStore();
    const prefs = prefsOver(store);

    prefs.setBoolean(PREF_KEYS.swipeLessonDone, true);

    expect(prefs.getBoolean(PREF_KEYS.swipeLessonDone)).toBe(true);
    expect(store.values.get('onboarding.swipeLessonDone')).toBe(true);
    // The lesson and onboarding are separate flags.
    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(false);

    prefs.setBoolean(PREF_KEYS.swipeLessonDone, false);
    expect(prefs.getBoolean(PREF_KEYS.swipeLessonDone)).toBe(false);
  });

  it('round-trips a string, and reads undefined for one that was never set', () => {
    const prefs = prefsOver(memoryStore());

    expect(prefs.getString(PREF_KEYS.currentUidHash)).toBeUndefined();

    prefs.setString(PREF_KEYS.currentUidHash, 'ab12');

    expect(prefs.getString(PREF_KEYS.currentUidHash)).toBe('ab12');
  });

  it("keeps Discover's last collection under its own key, apart from the uid hash", () => {
    const store = memoryStore();
    const prefs = prefsOver(store);

    prefs.setString(PREF_KEYS.deckCollection, '1a2b3c4d:man');

    expect(prefs.getString(PREF_KEYS.deckCollection)).toBe('1a2b3c4d:man');
    expect(store.values.get('deck.collection')).toBe('1a2b3c4d:man');
    expect(prefs.getString(PREF_KEYS.currentUidHash)).toBeUndefined();
  });

  it('keeps the Appearance choice under its own key', () => {
    const store = memoryStore();
    const prefs = prefsOver(store);

    expect(prefs.getString(PREF_KEYS.appearance)).toBeUndefined();

    prefs.setString(PREF_KEYS.appearance, 'dark');

    expect(prefs.getString(PREF_KEYS.appearance)).toBe('dark');
    expect(store.values.get('appearance.colorScheme')).toBe('dark');
    expect(prefs.getString(PREF_KEYS.deckCollection)).toBeUndefined();
  });

  it('removes a key, so a removed flag reads false again', () => {
    const store = memoryStore();
    const prefs = prefsOver(store);
    prefs.setBoolean(PREF_KEYS.onboardingDone, true);
    prefs.setString(PREF_KEYS.currentUidHash, 'ab12');

    prefs.remove(PREF_KEYS.onboardingDone);
    prefs.remove(PREF_KEYS.currentUidHash);

    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(false);
    expect(prefs.getString(PREF_KEYS.currentUidHash)).toBeUndefined();
    expect(store.values.size).toBe(0);
  });
});
