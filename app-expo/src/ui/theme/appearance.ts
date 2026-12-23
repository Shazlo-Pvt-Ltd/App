/**
 * The Appearance choice (Light, Dark or System) and how it resolves to a colour scheme. Pure: no React,
 * no storage. The application layer stores the choice and hands AppThemeProvider an AppearanceStore.
 */
import type { ColorScheme } from '../tokens';

/** What the person chose in Profile. System follows the phone. */
export type AppearancePreference = 'system' | 'light' | 'dark';

/** The choices in the order the Appearance sheet lists them (profile.md). */
export const APPEARANCE_PREFERENCES = ['light', 'dark', 'system'] as const satisfies readonly AppearancePreference[];

/** A stored value as a preference: exactly one of the three, anything else (missing, old, mistyped) is System. */
export function parseAppearancePreference(value: string | undefined): AppearancePreference {
  return value === 'light' || value === 'dark' || value === 'system' ? value : 'system';
}

/**
 * The scheme the app draws in. A forced Light or Dark wins; System follows the phone, and a phone that
 * reports nothing gets light.
 */
export function resolveScheme(
  preference: AppearancePreference,
  system: 'light' | 'dark' | null | undefined,
): ColorScheme {
  if (preference !== 'system') return preference;
  return system === 'dark' ? 'dark' : 'light';
}

/** Where the choice is kept. It reads synchronously, so the first render already has it. */
export interface AppearanceStore {
  read(): AppearancePreference;
  write(preference: AppearancePreference): void;
}

/** A store in memory, for tests and previews. */
export function memoryAppearanceStore(initial: AppearancePreference = 'system'): AppearanceStore {
  let current = initial;
  return {
    read: () => current,
    write: (preference) => {
      current = preference;
    },
  };
}
