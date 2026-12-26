/**
 * The full dark smoke test (Phase C integration): every distinct screen routes.test.tsx reaches, through
 * the real Expo Router tree, drawn with Appearance set to Dark. The account-gated routes it lists that
 * are not here (/bag/[lineId], /checkout/address and /result, /orders/[id] and its return,
 * /addresses/edit, /closets/[id] and its share) draw the same join gate as /cart, /orders, /addresses,
 * /closets and /checkout/review, and /p/<slug> draws the product or the not-found screen, both below.
 * For each route:
 * - no colour that only the light palette has is drawn (findLightOnlyColours);
 * - a light pass and a dark pass of the same route differ in every colour, except inside the subtrees the
 *   design keeps in both themes (diffColours). This is what catches a missed #FFFFFF card, #111111 text
 *   or #143A5E label, which findLightOnlyColours cannot see because dark keeps those values elsewhere;
 * - the screen's own background (the nearest one drawn behind its heading) is the dark ink, #0E0B09,
 *   Welcome's black, or for the swipe lesson the dark card its heading sits on, #1A1512.
 * Kept outside src/app, where every file is a route.
 */
import { renderRouter, screen } from 'expo-router/testing-library';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import { processColor } from 'react-native';

import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';
import type * as SessionProviderModule from '../session/SessionProvider';
import { findDiscover } from './discover';
import {
  clearStoredAppearance,
  diffColours,
  findLightOnlyColours,
  setStoredAppearance,
  styleOf,
  type DiffAllow,
  type HostTree,
} from './theme';

jest.mock('expo-system-ui', () => ({ setBackgroundColorAsync: jest.fn(async () => {}) }));

/**
 * The person is a guest. No Core answers here, so the app's own session would end in `error`, where an
 * account screen offers Try again instead of the join gate (RequireAccount.test.tsx).
 */
jest.mock('../session/SessionProvider', () => ({
  ...jest.requireActual<typeof SessionProviderModule>('../session/SessionProvider'),
  useSessionState: () => ({ status: 'guest', uid: 'g1' }),
}));

const APP_DIR = join(__dirname, '..', 'app');
const prefs = openPrefs();

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routeFiles(path) : /\.tsx$/.test(name) ? [path] : [];
  });
}

interface Instance {
  props: { style?: unknown };
  parent: Instance | null;
}

/** The nearest background drawn behind a node that is not transparent. */
function backgroundBehind(start: unknown): unknown {
  for (let node = (start as Instance).parent; node; node = node.parent) {
    const { backgroundColor } = styleOf(node);
    if (backgroundColor === undefined) continue;
    const colour = processColor(backgroundColor as string);
    if (typeof colour === 'number' && colour >>> 24 === 0) continue;
    return backgroundColor;
  }
  return undefined;
}

/**
 * The subtrees the design keeps in both themes: a product card's front and its photo (the deck's top
 * card), the review photo viewer, Welcome (S-01 is black in both) and the lesson's demo card.
 */
const KEPT: DiffAllow = {
  testIDs: ['deck-top-card', 'review-photo-viewer', 'welcome-screen', 'lesson-card', 'lesson-card-face'],
};

type Ready = () => Promise<unknown>;
const heading =
  (name: string): Ready =>
  () =>
    screen.findByRole('header', { name });

/** Each route with what marks it as drawn: the same anchors as routes.test.tsx. */
const ROUTES: [url: string, ready: Ready, background: string][] = [
  ['/', findDiscover, '#0E0B09'],
  ['/stores', heading('Stores'), '#0E0B09'],
  ['/liked', heading('Liked Stuff'), '#0E0B09'],
  ['/cart', heading('Your bag lives in your account'), '#0E0B09'],
  ['/closets', heading('Closets live in your account'), '#0E0B09'],
  ['/profile', heading('Profile'), '#0E0B09'],
  ['/welcome', heading('Shazlo'), '#000000'],
  ['/sign-in', heading('Sign in to Shazlo'), '#0E0B09'],
  ['/sign-up', heading('Create your account'), '#0E0B09'],
  ['/verify-email', heading('Check your inbox!'), '#0E0B09'],
  ['/finish-sign-up', heading('Finish creating your account'), '#0E0B09'],
  ['/about', heading('About us'), '#0E0B09'],
  ['/help', heading('Help and support'), '#0E0B09'],
  ['/feedback', heading('Give your feedback'), '#0E0B09'],
  // S-16 is a sheet: its title sits on the sheet's card.
  ['/filters', heading('Filters'), '#1A1512'],
  ['/orders', heading('Your orders live in your account'), '#0E0B09'],
  ['/addresses', heading('Addresses live in your account'), '#0E0B09'],
  ['/checkout/review', heading('Checking out needs an account'), '#0E0B09'],
  // A guest is sent back to Profile (routes.test.tsx); the dialog itself is swept in deleteAccountScreen.test.
  ['/settings/delete-account', heading('Profile'), '#0E0B09'],
  ['/store?kind=LABEL&id=Zara&name=Zara', heading('Zara'), '#0E0B09'],
  ['/liked/9a1b2c3d', heading('Liked Stuff'), '#0E0B09'],
  ['/product/9a1b2c3d', heading('Product'), '#0E0B09'],
  // The lesson's heading sits on its card, so the nearest background is the card's, not the screen's.
  ['/how-it-works', heading('Swipe right to like'), '#1A1512'],
  ['/diagnostics', heading('Diagnostics'), '#0E0B09'],
  // A closet invite, open to a guest too (P4b).
  ['/c/AbC_12-xyz', () => screen.findByRole('button', { name: 'Close' }), '#0E0B09'],
  // An unknown link: the not-found screen.
  ['/closet/old-legacy-link', heading('Page not found'), '#0E0B09'],
];

/** Draws `url` in `scheme` and returns its host tree and the background behind its anchor, then unmounts. */
async function pass(url: string, ready: Ready, scheme: 'light' | 'dark') {
  setStoredAppearance(scheme);
  const result = await renderRouter(APP_DIR, { initialUrl: url });
  const anchor = await ready();
  const tree = result.toJSON() as HostTree;
  const background = backgroundBehind(anchor);
  await result.unmount();
  return { tree, background };
}

// Each case mounts the whole app twice, as in routes.test.tsx.
jest.setTimeout(60_000);

// As in routes.test.tsx: compiling the app's modules on a cold cache takes far longer than a render.
beforeAll(() => {
  for (const file of routeFiles(APP_DIR)) jest.requireActual(file);
}, 300_000);

beforeEach(() => {
  // A device that has seen onboarding and the lesson, so `/` is Discover.
  prefs.setBoolean(PREF_KEYS.onboardingDone, true);
  prefs.setBoolean(PREF_KEYS.swipeLessonDone, true);
});

afterEach(() => {
  clearStoredAppearance();
});

describe('every route in dark', () => {
  it.each(ROUTES)('%s draws dark, with nothing left light', async (url, ready, background) => {
    const light = await pass(url, ready, 'light');
    const dark = await pass(url, ready, 'dark');

    // The sweep has colours to compare outside the kept subtrees, so an empty diff means something.
    expect(diffColours(light.tree, light.tree, { allow: KEPT }).length).toBeGreaterThan(0);
    expect(findLightOnlyColours(dark.tree)).toEqual([]);
    expect(diffColours(light.tree, dark.tree, { allow: KEPT })).toEqual([]);
    expect(dark.background).toBe(background);
  });
});
