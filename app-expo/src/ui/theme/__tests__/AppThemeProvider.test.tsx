import { act, render, renderHook, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { mockSystemScheme, styleOf } from '../../../test/theme';
import { lightColors } from '../../tokens';
import { memoryAppearanceStore, type AppearancePreference, type AppearanceStore } from '../appearance';
import { AppThemeProvider } from '../AppThemeProvider';
import { useAppearance, useColors, useScheme } from '../hooks';

/** The latest useAppearance() of the Controller, so a test can change the choice. */
let appearance: ReturnType<typeof useAppearance> | undefined;
let swatchRenders = 0;

function Controller({ onValue }: { onValue: (value: ReturnType<typeof useAppearance>) => void }) {
  onValue(useAppearance());
  return null;
}

/** Reads only the colours, and reports each render. */
function Swatch({ onRender }: { onRender: () => void }) {
  onRender();
  const c = useColors();
  return <View testID="swatch" style={{ backgroundColor: c.background }} />;
}

function SchemeLabel() {
  return <View testID={`scheme-${useScheme()}`} />;
}

const keepAppearance = (value: ReturnType<typeof useAppearance>) => {
  appearance = value;
};
const countSwatch = () => {
  swatchRenders += 1;
};

const tree = () => (
  <>
    <Controller onValue={keepAppearance} />
    <Swatch onRender={countSwatch} />
    <SchemeLabel />
  </>
);

async function mount(preference: AppearancePreference) {
  const store: AppearanceStore = memoryAppearanceStore(preference);
  jest.spyOn(store, 'write');
  const applyScheme = jest.fn<void, ['light' | 'dark' | 'auto']>();
  const ui = () => (
    <AppThemeProvider store={store} applyScheme={applyScheme}>
      {tree()}
    </AppThemeProvider>
  );
  const result = await render(ui());
  return { ...result, store, applyScheme, rerenderSame: () => result.rerender(ui()) };
}

const background = () => styleOf(screen.getByTestId('swatch')).backgroundColor;

beforeEach(() => {
  appearance = undefined;
  swatchRenders = 0;
});

describe('AppThemeProvider on System', () => {
  it('draws dark on a dark phone', async () => {
    mockSystemScheme('dark');
    await mount('system');

    expect(screen.getByTestId('scheme-dark')).toBeTruthy();
    expect(background()).toBe('#0E0B09');
  });

  it('draws light on a light phone', async () => {
    mockSystemScheme('light');
    await mount('system');

    expect(screen.getByTestId('scheme-light')).toBeTruthy();
    expect(background()).toBe('#FFFFFF');
  });

  it('draws light when the phone reports no scheme', async () => {
    mockSystemScheme(null);
    await mount('system');

    expect(background()).toBe('#FFFFFF');
  });

  it('follows a later change of the phone', async () => {
    mockSystemScheme('dark');
    const { rerenderSame } = await mount('system');
    expect(background()).toBe('#0E0B09');

    mockSystemScheme('light');
    await rerenderSame();

    expect(background()).toBe('#FFFFFF');
    expect(screen.getByTestId('scheme-light')).toBeTruthy();
  });

  it('tells the native side to follow the phone', async () => {
    const { applyScheme } = await mount('system');

    expect(applyScheme).toHaveBeenCalledWith('auto');
    expect(applyScheme).toHaveBeenCalledTimes(1);
  });
});

describe('AppThemeProvider with a stored choice', () => {
  it('keeps a stored Light on a dark phone', async () => {
    mockSystemScheme('dark');
    const { applyScheme } = await mount('light');

    expect(background()).toBe('#FFFFFF');
    expect(applyScheme).toHaveBeenCalledWith('light');
  });

  it('draws a stored Dark from the first render on a light phone, and tells the native side', async () => {
    mockSystemScheme('light');
    const { applyScheme } = await mount('dark');

    expect(background()).toBe('#0E0B09');
    expect(swatchRenders).toBe(1);
    expect(applyScheme).toHaveBeenCalledWith('dark');
  });
});

describe('setPreference', () => {
  it('stores the choice, redraws in it, and tells the native side; System goes back to auto', async () => {
    mockSystemScheme('light');
    const { store, applyScheme } = await mount('system');
    applyScheme.mockClear();

    await act(() => appearance?.setPreference('dark'));

    expect(store.write).toHaveBeenCalledWith('dark');
    expect(store.read()).toBe('dark');
    expect(background()).toBe('#0E0B09');
    expect(appearance).toMatchObject({ preference: 'dark', scheme: 'dark' });
    expect(applyScheme).toHaveBeenLastCalledWith('dark');

    await act(() => appearance?.setPreference('system'));

    expect(store.read()).toBe('system');
    expect(background()).toBe('#FFFFFF');
    expect(appearance).toMatchObject({ preference: 'system', scheme: 'light' });
    expect(applyScheme).toHaveBeenLastCalledWith('auto');
  });

  it('does not redraw what reads only the colours when the scheme stays the same', async () => {
    mockSystemScheme('light');
    await mount('system');
    const before = swatchRenders;

    await act(() => appearance?.setPreference('light'));
    await act(() => appearance?.setPreference('system'));

    expect(appearance?.preference).toBe('system');
    expect(swatchRenders).toBe(before);

    await act(() => appearance?.setPreference('dark'));

    expect(swatchRenders).toBe(before + 1);
  });
});

describe('outside any provider', () => {
  it('is light on System, with a setPreference that does nothing', async () => {
    const { result } = await renderHook(() => ({ colors: useColors(), appearance: useAppearance() }));

    expect(result.current.colors).toBe(lightColors);
    expect(result.current.appearance).toMatchObject({ preference: 'system', scheme: 'light' });
    expect(() => result.current.appearance.setPreference('dark')).not.toThrow();
  });

  it('stays light even on a dark phone: only the provider reads the phone', async () => {
    mockSystemScheme('dark');
    const Wrapper = ({ children }: { children: ReactNode }) => <>{children}</>;
    const { result } = await renderHook(() => useScheme(), { wrapper: Wrapper });

    expect(result.current).toBe('light');
  });
});
