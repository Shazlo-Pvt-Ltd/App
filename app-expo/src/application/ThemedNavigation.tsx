/**
 * The app shell on the theme: the navigation theme every Stack and Tabs scene draws its background
 * from, the status bar, and the root view's background behind every screen, modal and the keyboard.
 */
import { requireOptionalNativeModule } from 'expo';
import { DarkTheme, DefaultTheme, ThemeProvider, useIsFocused, type Theme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, type ReactNode } from 'react';

import { useColors, useScheme, type ColorScheme, type ThemeColors } from '../ui';

/** React Navigation's theme for a scheme: its own base (fonts included), with the app's colours. */
export function navigationTheme(scheme: ColorScheme, c: ThemeColors): Theme {
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  return {
    ...base,
    dark: scheme === 'dark',
    colors: {
      ...base.colors,
      primary: c.brand,
      background: c.background,
      card: c.tabBar,
      text: c.textPrimary,
      border: c.tabBorder,
      notification: c.accent,
    },
  };
}

type SystemUI = typeof import('expo-system-ui');

/**
 * expo-system-ui is native: a development build made before it was added does not have it, and its
 * module throws on import without the native side (requireNativeModule). Then the root view keeps its
 * colour until the next build. So it is loaded only once the native side is known to be there, with a
 * require: Jest cannot run a dynamic import() without --experimental-vm-modules. Any failure is
 * cosmetic and ignored.
 */
async function defaultSetRootBackground(color: string): Promise<void> {
  if (requireOptionalNativeModule('ExpoSystemUI') === null) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded only when the native module exists
    const systemUI = require('expo-system-ui') as SystemUI;
    await systemUI.setBackgroundColorAsync(color);
  } catch {
    // The root view keeps its colour.
  }
}

export interface ThemedNavigationProps {
  children: ReactNode;
  /** Sets the root view's background. The app uses expo-system-ui; tests pass a mock. */
  setRootBackground?: (color: string) => Promise<void> | void;
}

/**
 * Inside AppThemeProvider, around the root navigator. The status bar style is explicit (never 'auto'),
 * so it follows the in-app Light or Dark choice at once, not only the phone's setting.
 */
export function ThemedNavigation({ children, setRootBackground = defaultSetRootBackground }: ThemedNavigationProps) {
  const scheme = useScheme();
  const c = useColors();
  const theme = useMemo(() => navigationTheme(scheme, c), [scheme, c]);

  useEffect(() => {
    void setRootBackground(c.background);
  }, [c.background, setRootBackground]);

  return (
    <ThemeProvider value={theme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      {children}
    </ThemeProvider>
  );
}

export interface StatusBarOverrideProps {
  style: 'light' | 'dark';
  /** Whether the screen is focused. expo-router's by default; tests outside a navigator pass their own. */
  useFocused?: () => boolean;
}

/**
 * The status bar for a screen whose background ignores the theme (Welcome is black in both). Several
 * StatusBars merge in mount order, so this one wins while its screen is focused, and once it unmounts
 * (the screen loses focus or closes) the root one applies again.
 */
export function StatusBarOverride({ style, useFocused = useIsFocused }: StatusBarOverrideProps) {
  const focused = useFocused();
  return focused ? <StatusBar style={style} /> : null;
}
