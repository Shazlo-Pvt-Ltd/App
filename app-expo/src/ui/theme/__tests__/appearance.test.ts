import { APPEARANCE_PREFERENCES, memoryAppearanceStore, parseAppearancePreference, resolveScheme } from '../appearance';

describe('parseAppearancePreference', () => {
  it.each(['system', 'light', 'dark'] as const)('keeps %s', (value) => {
    expect(parseAppearancePreference(value)).toBe(value);
  });

  it.each([undefined, '', 'auto', 'DARK', 'unspecified'])('reads %p as System', (value) => {
    expect(parseAppearancePreference(value)).toBe('system');
  });
});

describe('resolveScheme', () => {
  it.each([
    ['system', 'dark', 'dark'],
    ['system', 'light', 'light'],
    ['system', null, 'light'],
    ['system', undefined, 'light'],
    ['light', 'dark', 'light'],
    ['dark', 'light', 'dark'],
    ['dark', null, 'dark'],
  ] as const)('%s on a %p phone draws %s', (preference, system, scheme) => {
    expect(resolveScheme(preference, system)).toBe(scheme);
  });
});

describe('APPEARANCE_PREFERENCES', () => {
  it("is the sheet's order: Light, Dark, System", () => {
    expect(APPEARANCE_PREFERENCES).toEqual(['light', 'dark', 'system']);
  });
});

describe('memoryAppearanceStore', () => {
  it('starts on System unless told otherwise, and keeps what is written', () => {
    expect(memoryAppearanceStore().read()).toBe('system');
    const store = memoryAppearanceStore('dark');
    expect(store.read()).toBe('dark');

    store.write('light');

    expect(store.read()).toBe('light');
  });
});
