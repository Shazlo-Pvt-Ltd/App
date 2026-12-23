import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Appearance, useColorScheme } from 'react-native';

import { resolveScheme, type AppearancePreference, type AppearanceStore } from './appearance';
import { AppearanceContext, SchemeContext, type AppearanceValue } from './context';

export interface AppThemeProviderProps {
  /** Where the Appearance choice is kept (MMKV prefs in the app, memory in tests). */
  store: AppearanceStore;
  children: ReactNode;
  /**
   * Tells the native side which scheme to draw alerts, pickers and the keyboard in. React Native's
   * Appearance.setColorScheme: 'auto' follows the phone. Tests pass a mock.
   */
  applyScheme?: (scheme: 'light' | 'dark' | 'auto') => void;
}

/**
 * Light, Dark or System for everything below it. The saved choice is read on the first render (MMKV reads
 * synchronously), so a forced Dark never flashes light. The scheme is resolved here in JavaScript from the
 * choice, so it never waits for the native change event; native UI follows through `applyScheme`.
 */
export function AppThemeProvider({ store, children, applyScheme = Appearance.setColorScheme }: AppThemeProviderProps) {
  const [preference, setPreferenceState] = useState<AppearancePreference>(() => store.read());
  const system = useColorScheme();
  const scheme = resolveScheme(preference, system);

  useEffect(() => {
    applyScheme(preference === 'system' ? 'auto' : preference);
  }, [preference, applyScheme]);

  const setPreference = useCallback(
    (next: AppearancePreference) => {
      store.write(next);
      setPreferenceState(next);
    },
    [store],
  );

  const appearance = useMemo<AppearanceValue>(() => ({ preference, setPreference }), [preference, setPreference]);

  return (
    <AppearanceContext.Provider value={appearance}>
      <SchemeContext.Provider value={scheme}>{children}</SchemeContext.Provider>
    </AppearanceContext.Provider>
  );
}
