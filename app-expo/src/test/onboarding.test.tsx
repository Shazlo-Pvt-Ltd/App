/** First launch through the real Expo Router tree. Kept outside src/app, where every file is a route. */
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';

import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';
import { findDiscover } from './discover';

const APP_DIR = join(__dirname, '..', 'app');
const prefs = openPrefs();

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routeFiles(path) : /\.tsx$/.test(name) ? [path] : [];
  });
}

// Each case mounts the whole app, as in routes.test.tsx.
jest.setTimeout(60_000);

// As in routes.test.tsx: compiling the app's modules on a cold cache takes far longer than a render,
// so it is done here, outside the first test's time limit.
beforeAll(() => {
  for (const file of routeFiles(APP_DIR)) jest.requireActual(file);
}, 300_000);

beforeEach(() => {
  prefs.remove(PREF_KEYS.onboardingDone);
  prefs.remove(PREF_KEYS.swipeLessonDone);
});

describe('first launch', () => {
  it('opens Welcome instead of Discover on a device that has not seen onboarding', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    expect(await screen.findByRole('header', { name: 'Shazlo' })).toBeTruthy();
    expect(screen).toHavePathname('/welcome');
  });

  it('Start swiping opens the swipe lesson; Skip opens Discover and never shows onboarding again', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Start swiping' }));
    expect(await screen.findByRole('header', { name: 'Swipe right to like' })).toBeTruthy();
    expect(screen).toHavePathname('/how-it-works');

    await fireEvent.press(screen.getByRole('button', { name: 'Skip' }));

    expect(await findDiscover()).toBeTruthy();
    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(true);
    expect(prefs.getBoolean(PREF_KEYS.swipeLessonDone)).toBe(true);
  });

  it("the lesson's four steps end on Start swiping, which opens Discover", async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Start swiping' }));
    expect(await screen.findByRole('header', { name: 'Swipe right to like' })).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('header', { name: 'Swipe left to pass' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('header', { name: 'Swipe up to add to bag' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('header', { name: 'Swipe down to save' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping' }));

    expect(await findDiscover()).toBeTruthy();
    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(true);
    expect(prefs.getBoolean(PREF_KEYS.swipeLessonDone)).toBe(true);
  });

  it('Skip on a deep link to the lesson also opens Discover and marks both done', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/how-it-works' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Skip' }));
    expect(await findDiscover()).toBeTruthy();
    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(true);
    expect(prefs.getBoolean(PREF_KEYS.swipeLessonDone)).toBe(true);
  });

  it("runs the lesson once per device: once done, Welcome's Start swiping goes straight to Discover", async () => {
    // As after signing out: Welcome shows again, but this device has already had the lesson.
    prefs.setBoolean(PREF_KEYS.swipeLessonDone, true);
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Start swiping' }));

    expect(await findDiscover()).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Swipe right to like' })).toBeNull();
    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(true);
  });

  it('"I have an account" opens Sign in over Discover and marks onboarding done', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'I have an account' }));
    expect(await screen.findByRole('header', { name: 'Sign in to Shazlo' })).toBeTruthy();
    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(true);
    // The lesson was not seen, so a later Start swiping on Welcome still shows it.
    expect(prefs.getBoolean(PREF_KEYS.swipeLessonDone)).toBe(false);
  });

  it('opens Discover straight away once onboarding is done', async () => {
    prefs.setBoolean(PREF_KEYS.onboardingDone, true);
    await renderRouter(APP_DIR, { initialUrl: '/' });
    expect(await findDiscover()).toBeTruthy();
  });

  it('still opens a link to another screen on a new device', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/product/9a1b2c3d' });
    expect(await screen.findByRole('header', { name: 'Product' })).toBeTruthy();
    expect(screen).toHavePathname('/product/9a1b2c3d');
  });
});
