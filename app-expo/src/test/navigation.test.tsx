/** The app's navigation as in the design screens, through the real Expo Router tree. */
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';

import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';
import { findDiscover } from './discover';

const APP_DIR = join(__dirname, '..', 'app');

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routeFiles(path) : /\.tsx$/.test(name) ? [path] : [];
  });
}

jest.setTimeout(60_000);

beforeAll(() => {
  // As in routes.test.tsx: compile the app's modules outside the first test's time limit.
  for (const file of routeFiles(APP_DIR)) jest.requireActual(file);
  openPrefs().setBoolean(PREF_KEYS.onboardingDone, true);
}, 300_000);

// A tab is labelled "Stores, tab, 3 of …", except Bag, whose label is the app's own ("Bag",
// "Bag, 3 items"). Matched in full: Discover's filter row also has a "Stores" chip (P5).
const TAB_LABELS = [
  /^Discover, tab, 1 of/,
  /^Closets, tab, 2 of/,
  /^Stores, tab, 3 of/,
  /^Liked, tab, 4 of/,
  /^Bag(,|$)/,
];

describe('navigation', () => {
  it('has the five tabs of the design, in order, and no Profile tab', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await findDiscover();
    const tabs = TAB_LABELS.map((label) => screen.getByLabelText(label));
    expect(tabs).toHaveLength(5);
    expect(screen.queryByLabelText(/^Profile, tab/)).toBeNull();
  });

  it('a guest gets JOIN NOW in the Discover header, which opens Create an account', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'JOIN NOW' }));
    expect(await screen.findByRole('header', { name: 'Create your account' })).toBeTruthy();
  });

  it('the Closets tab shows a guest the designed gate', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await findDiscover();
    await fireEvent.press(screen.getByLabelText(/^Closets/));
    expect(await screen.findByRole('header', { name: 'Closets live in your account' })).toBeTruthy();
  });

  it('Profile still opens at /profile, with the tab bar under it', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/profile' });
    expect(await screen.findByRole('header', { name: 'Profile' })).toBeTruthy();
    expect(screen.getByLabelText(/^Discover/)).toBeTruthy();
  });
});
