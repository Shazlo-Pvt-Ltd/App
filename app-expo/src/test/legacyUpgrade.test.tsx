/**
 * The real app on its first launch over the old one (architecture section 13): the old app's data is
 * cleared before anything reads it or a session starts, a person who did the old tutorial is not sent
 * to Welcome, and the notice about what did not come across shows once.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';

import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';
import { findDiscover } from './discover';

const APP_DIR = join(__dirname, '..', 'app');

const mockAuth = { currentUser: null as { uid: string } | null };
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: () => mockAuth,
  getIdToken: async () => 'test-id-token',
  signInAnonymously: async () => {
    mockAuth.currentUser = { uid: 'guest-1' };
    return { user: mockAuth.currentUser };
  },
}));

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routeFiles(path) : /\.tsx$/.test(name) ? [path] : [];
  });
}

const prefs = openPrefs();
const realFetch = global.fetch;
/** Whether the cleanup had finished when each request reached Core. */
let cleanedWhenAsked: boolean[] = [];

jest.setTimeout(60_000);

beforeAll(() => {
  // As in routes.test.tsx: compile the app's modules outside the first test's time limit.
  for (const file of routeFiles(APP_DIR)) jest.requireActual(file);
}, 300_000);

beforeEach(async () => {
  mockAuth.currentUser = null;
  cleanedWhenAsked = [];
  for (const key of [PREF_KEYS.onboardingDone, PREF_KEYS.legacyCleanupDone, PREF_KEYS.legacyNoticePending]) {
    prefs.remove(key);
  }
  await AsyncStorage.clear();
  global.fetch = jest.fn(async () => {
    cleanedWhenAsked.push(prefs.getBoolean(PREF_KEYS.legacyCleanupDone));
    throw new TypeError('Network request failed');
  }) as unknown as typeof fetch;
});

afterEach(() => {
  global.fetch = realFetch;
});

const notice = () => screen.queryByRole('header', { name: 'Welcome to the new Shazlo' });

it('opens Discover for a person who did the old tutorial, and says once what was not carried over', async () => {
  await AsyncStorage.setItem('tutorialCompleted', 'true');
  await AsyncStorage.setItem('persist:root', '{"user":"{}"}');

  const first = await renderRouter(APP_DIR, { initialUrl: '/' });
  expect(await screen.findByRole('header', { name: 'Welcome to the new Shazlo' })).toBeTruthy();
  expect(screen.getByText(/Accounts from earlier versions are not carried over/)).toBeTruthy();
  expect(screen).toHavePathname('/');
  expect(await AsyncStorage.getItem('persist:root')).toBeNull();
  await waitFor(() => expect(cleanedWhenAsked.length).toBeGreaterThan(0));
  expect(cleanedWhenAsked).not.toContain(false);

  await fireEvent.press(screen.getByRole('button', { name: 'OK' }));
  expect(notice()).toBeNull();
  expect(await findDiscover()).toBeTruthy();
  expect(prefs.getBoolean(PREF_KEYS.legacyNoticePending)).toBe(false);
  await first.unmount();

  await renderRouter(APP_DIR, { initialUrl: '/' });
  expect(await findDiscover()).toBeTruthy();
  expect(notice()).toBeNull();
});

it('says nothing on a phone that never had the old app, and starts it at Welcome', async () => {
  await renderRouter(APP_DIR, { initialUrl: '/' });
  expect(await screen.findByRole('header', { name: 'Shazlo' })).toBeTruthy();
  expect(screen).toHavePathname('/welcome');
  expect(notice()).toBeNull();
});
