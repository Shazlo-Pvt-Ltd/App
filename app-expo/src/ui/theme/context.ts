/**
 * The theme's two contexts. Internal: components read them through the hooks in hooks.ts, and only the
 * test helpers in src/test/theme.tsx import this file directly.
 *
 * Two contexts, so a preference change that keeps the same scheme (System on a light phone to Light)
 * re-renders only what reads the preference (the Appearance row), not every styled component.
 * Both defaults are light and System, so anything rendered without a provider (most tests) is light.
 */
import { createContext } from 'react';

import type { ColorScheme } from '../tokens';
import type { AppearancePreference } from './appearance';

export const SchemeContext = createContext<ColorScheme>('light');

export interface AppearanceValue {
  preference: AppearancePreference;
  setPreference(preference: AppearancePreference): void;
}

export const AppearanceContext = createContext<AppearanceValue>({
  preference: 'system',
  setPreference: () => {},
});
