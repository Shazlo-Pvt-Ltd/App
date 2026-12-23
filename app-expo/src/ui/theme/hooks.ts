/**
 * The theme hooks. None is called useTheme: expo-router already exports one (React Navigation's).
 */
import { useContext } from 'react';

import { palettes, washPalettes, type ColorScheme, type ThemeColors, type Washes } from '../tokens';
import type { AppearancePreference } from './appearance';
import { AppearanceContext, SchemeContext } from './context';

/** The scheme the app draws in now. Light outside any provider. */
export function useScheme(): ColorScheme {
  return useContext(SchemeContext);
}

/** The active palette. The same object for a scheme, so memoised children do not churn. */
export function useColors(): ThemeColors {
  return palettes[useScheme()];
}

/** The active washes (gradients), the same object for a scheme. */
export function useWashes(): Washes {
  return washPalettes[useScheme()];
}

/** The Appearance choice, a way to change it, and the scheme it resolves to. For the Appearance row. */
export function useAppearance(): {
  preference: AppearancePreference;
  setPreference(preference: AppearancePreference): void;
  scheme: ColorScheme;
} {
  const { preference, setPreference } = useContext(AppearanceContext);
  const scheme = useScheme();
  return { preference, setPreference, scheme };
}
