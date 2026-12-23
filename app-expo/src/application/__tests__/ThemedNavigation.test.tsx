import { act, render, screen } from '@testing-library/react-native';
import { useTheme } from 'expo-router';
import { StatusBar, View } from 'react-native';

import { darkColors, lightColors, SchemeProvider, styleOf } from '../../test/theme';
import { AppThemeProvider, memoryAppearanceStore, useAppearance } from '../../ui';
import { navigationTheme, StatusBarOverride, ThemedNavigation } from '../ThemedNavigation';

const noRootBackground = () => {};

/** Draws React Navigation's theme as the screens below ThemedNavigation would read it. */
function NavThemeProbe() {
  const { colors: nav } = useTheme();
  return (
    <>
      <View testID="nav-background" style={{ backgroundColor: nav.background }} />
      <View testID="nav-card" style={{ backgroundColor: nav.card }} />
    </>
  );
}

/** Hands the Appearance choice to the test, so it can change it. */
function Controller({ onValue }: { onValue: (value: ReturnType<typeof useAppearance>) => void }) {
  onValue(useAppearance());
  return null;
}

/**
 * React Native's StatusBar renders nothing, and this Testing Library has no query by component type, so
 * the bar is read from React Native's own stack of mounted StatusBars: the native bar gets the merge of
 * that stack, where the last mounted entry that sets a style wins.
 */
function statusBarStyles(): string[] {
  const { _propsStack: stack } = StatusBar as unknown as { _propsStack: { barStyle?: { value: string } }[] };
  return stack.flatMap((entry) => (entry.barStyle ? [entry.barStyle.value] : []));
}

const barStyle = () => statusBarStyles().at(-1);

describe('navigationTheme', () => {
  it('gives the dark palette to React Navigation in dark', () => {
    const theme = navigationTheme('dark', darkColors);
    expect(theme.dark).toBe(true);
    expect(theme.colors).toEqual({
      background: '#0E0B09',
      card: '#17120E',
      text: '#FFFCE3',
      border: '#2E2622',
      primary: '#FAB62A',
      notification: '#FAB62A',
    });
  });

  it('gives the light palette in light', () => {
    const theme = navigationTheme('light', lightColors);
    expect(theme.dark).toBe(false);
    expect(theme.colors).toEqual({
      background: '#FFFFFF',
      card: '#FFFFFF',
      text: '#111111',
      border: '#EFEFF2',
      primary: '#143A5E',
      notification: '#FAB62A',
    });
  });

  it("keeps the base theme's fonts", () => {
    expect(navigationTheme('dark', darkColors).fonts).toBeDefined();
    expect(navigationTheme('light', lightColors).fonts.regular).toBeDefined();
  });
});

describe('ThemedNavigation', () => {
  it('draws light status-bar icons in dark', async () => {
    await render(
      <SchemeProvider scheme="dark">
        <ThemedNavigation setRootBackground={noRootBackground}>
          <View />
        </ThemedNavigation>
      </SchemeProvider>,
    );
    expect(barStyle()).toBe('light-content');
  });

  it('draws dark status-bar icons in light', async () => {
    await render(
      <SchemeProvider scheme="light">
        <ThemedNavigation setRootBackground={noRootBackground}>
          <View />
        </ThemedNavigation>
      </SchemeProvider>,
    );
    expect(barStyle()).toBe('dark-content');
  });

  it('sets the root background to the scheme background, again when the choice changes', async () => {
    const setRootBackground = jest.fn();
    let appearance: ReturnType<typeof useAppearance> | undefined;
    const keep = (value: ReturnType<typeof useAppearance>) => {
      appearance = value;
    };
    await render(
      <AppThemeProvider store={memoryAppearanceStore('light')} applyScheme={noRootBackground}>
        <ThemedNavigation setRootBackground={setRootBackground}>
          <Controller onValue={keep} />
        </ThemedNavigation>
      </AppThemeProvider>,
    );
    expect(setRootBackground).toHaveBeenLastCalledWith('#FFFFFF');
    expect(barStyle()).toBe('dark-content');

    await act(async () => appearance?.setPreference('dark'));

    expect(setRootBackground).toHaveBeenLastCalledWith('#0E0B09');
    expect(setRootBackground.mock.calls).toEqual([['#FFFFFF'], ['#0E0B09']]);
    // The status bar follows the in-app choice at once.
    expect(barStyle()).toBe('light-content');
  });

  it("gives screens below it the scheme's navigation colours", async () => {
    await render(
      <SchemeProvider scheme="dark">
        <ThemedNavigation setRootBackground={noRootBackground}>
          <NavThemeProbe />
        </ThemedNavigation>
      </SchemeProvider>,
    );
    expect(styleOf(screen.getByTestId('nav-background')).backgroundColor).toBe('#0E0B09');
    expect(styleOf(screen.getByTestId('nav-card')).backgroundColor).toBe('#17120E');
  });
});

describe('StatusBarOverride', () => {
  it('draws its own style while its screen is focused, whatever the scheme', async () => {
    await render(
      <SchemeProvider scheme="light">
        <StatusBarOverride style="light" useFocused={() => true} />
      </SchemeProvider>,
    );
    expect(barStyle()).toBe('light-content');
  });

  it('draws nothing while its screen is not focused', async () => {
    await render(
      <SchemeProvider scheme="light">
        <StatusBarOverride style="light" useFocused={() => false} />
      </SchemeProvider>,
    );
    expect(statusBarStyles()).toEqual([]);
  });
});
