/**
 * The app shell in dark through the real Expo Router tree: the tab bar, the status bar and the root
 * view's background. Only what the shell owns is checked here; the screens' own colours are converted
 * screen by screen and checked elsewhere. Kept outside src/app, where every file is a route.
 */
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { setBackgroundColorAsync } from 'expo-system-ui';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import { StatusBar } from 'react-native';

import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';
import { findDiscover } from './discover';
import { clearStoredAppearance, mockSystemScheme, setStoredAppearance, styleOf } from './theme';

jest.mock('expo-system-ui', () => ({ setBackgroundColorAsync: jest.fn(async () => {}) }));

const APP_DIR = join(__dirname, '..', 'app');
const prefs = openPrefs();

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routeFiles(path) : /\.tsx$/.test(name) ? [path] : [];
  });
}

/**
 * The status bar style the phone gets: React Native merges the mounted StatusBars in mount order, the
 * last that sets a style winning. React Native's StatusBar renders nothing, so it is read from its stack.
 */
function barStyle(): string | undefined {
  const { _propsStack: stack } = StatusBar as unknown as { _propsStack: { barStyle?: { value: string } }[] };
  return stack.flatMap((entry) => (entry.barStyle ? [entry.barStyle.value] : [])).at(-1);
}

interface Instance {
  props: { style?: unknown };
  parent: Instance | null;
}

/** The tab bar: the nearest view above the Discover tab button that draws the bar's top line. */
function tabBarStyle(): Record<string, unknown> {
  let node = screen.getByLabelText(/^Discover/) as unknown as Instance | null;
  while (node) {
    const style = styleOf(node);
    if (style.borderTopColor !== undefined) return style;
    node = node.parent;
  }
  throw new Error('No tab bar above the Discover tab');
}

/** Every background drawn above a node, nearest first. */
function backgroundsAbove(start: unknown): unknown[] {
  const found: unknown[] = [];
  for (let node = (start as Instance).parent; node; node = node.parent) {
    const { backgroundColor } = styleOf(node);
    if (backgroundColor !== undefined) found.push(backgroundColor);
  }
  return found;
}

// Each case mounts the whole app, as in routes.test.tsx.
jest.setTimeout(60_000);

// As in routes.test.tsx: compiling the app's modules on a cold cache takes far longer than a render.
beforeAll(() => {
  for (const file of routeFiles(APP_DIR)) jest.requireActual(file);
}, 300_000);

beforeEach(() => {
  prefs.setBoolean(PREF_KEYS.onboardingDone, true);
  prefs.setBoolean(PREF_KEYS.swipeLessonDone, true);
  jest.mocked(setBackgroundColorAsync).mockClear();
});

afterEach(() => {
  clearStoredAppearance();
});

describe('the app shell in dark', () => {
  it('draws the tab bar dark, light status-bar icons and a dark root background', async () => {
    setStoredAppearance('dark');
    await renderRouter(APP_DIR, { initialUrl: '/' });
    const discover = await findDiscover();

    const bar = tabBarStyle();
    expect(bar.backgroundColor).toBe('#17120E');
    expect(bar.borderTopColor).toBe('#2E2622');
    expect(barStyle()).toBe('light-content');
    await waitFor(() => expect(setBackgroundColorAsync).toHaveBeenCalledWith('#0E0B09'));
    // The navigation theme gives the Stack and Tabs scenes behind Discover the dark background.
    expect(backgroundsAbove(discover)).toContain('#0E0B09');
    expect(backgroundsAbove(discover)).not.toContain('#FFFFFF');
  });

  it('follows a dark phone when no choice is stored (System)', async () => {
    mockSystemScheme('dark');
    await renderRouter(APP_DIR, { initialUrl: '/' });
    expect(await findDiscover()).toBeTruthy();

    expect(tabBarStyle().backgroundColor).toBe('#17120E');
    expect(barStyle()).toBe('light-content');
  });

  it('keeps the light look in light', async () => {
    setStoredAppearance('light');
    await renderRouter(APP_DIR, { initialUrl: '/' });
    expect(await findDiscover()).toBeTruthy();

    expect(tabBarStyle().backgroundColor).toBe('#FFFFFF');
    expect(tabBarStyle().borderTopColor).toBe('#EFEFF2');
    expect(barStyle()).toBe('dark-content');
    await waitFor(() => expect(setBackgroundColorAsync).toHaveBeenCalledWith('#FFFFFF'));
  });
});

describe("Welcome's status bar (S-01 is black in both themes)", () => {
  it.each(['light', 'dark'] as const)('is light in %s', async (scheme) => {
    setStoredAppearance(scheme);
    await renderRouter(APP_DIR, { initialUrl: '/welcome' });
    expect(await screen.findByRole('header', { name: 'Shazlo' })).toBeTruthy();
    expect(barStyle()).toBe('light-content');
  });

  it('gives the status bar back to the theme once Welcome closes (light)', async () => {
    setStoredAppearance('light');
    await renderRouter(APP_DIR, { initialUrl: '/welcome' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Start swiping' }));

    expect(await findDiscover()).toBeTruthy();
    expect(barStyle()).toBe('dark-content');
  });

  it('gives it back while Welcome stays under another screen (light)', async () => {
    setStoredAppearance('light');
    // Start swiping opens the lesson over Welcome on a device that has not had it.
    prefs.setBoolean(PREF_KEYS.onboardingDone, false);
    prefs.setBoolean(PREF_KEYS.swipeLessonDone, false);
    await renderRouter(APP_DIR, { initialUrl: '/welcome' });
    expect(await screen.findByRole('header', { name: 'Shazlo' })).toBeTruthy();
    expect(barStyle()).toBe('light-content');
    await fireEvent.press(await screen.findByRole('button', { name: 'Start swiping' }));

    expect(await screen.findByRole('header', { name: 'Swipe right to like' })).toBeTruthy();
    await waitFor(() => expect(barStyle()).toBe('dark-content'));
  });
});
