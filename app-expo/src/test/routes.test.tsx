/** Every MVP route resolves to its screen through the real Expo Router tree. Kept outside src/app, where every file is a route. */
import { renderRouter, screen } from 'expo-router/testing-library';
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

// Each case mounts the whole app (router, Apollo, Sentry, gestures).
jest.setTimeout(30_000);

describe('route tree', () => {
  // On a cold cache (always, in CI) compiling the app's modules takes far longer than a render.
  // Loading them here keeps that cost out of the per-test limit, which then measures rendering.
  beforeAll(() => {
    for (const file of routeFiles(APP_DIR)) jest.requireActual(file);
    // A device that has seen onboarding, so `/` is Discover (first launch: onboarding.test.tsx).
    openPrefs().setBoolean(PREF_KEYS.onboardingDone, true);
  }, 300_000);

  it('/ shows Discover', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    expect(await findDiscover()).toBeTruthy();
  });

  it.each([
    ['/stores', 'Stores'],
    ['/liked', 'Liked Stuff'],
    ['/liked/9a1b2c3d', 'Liked Stuff'],
    // The test app is never a customer, so routes that need an account show the join gate; the
    // screens behind it are covered for a customer in application/__tests__/RequireAccount.test.tsx.
    ['/cart', 'Your bag lives in your account'],
    ['/bag/9a1b2c3d', 'Your bag lives in your account'],
    ['/closets', 'Closets live in your account'],
    ['/profile', 'Profile'],
    ['/welcome', 'Shazlo'],
    ['/how-it-works', 'How it works'],
    ['/sign-in', 'Sign in to Shazlo'],
    ['/sign-up', 'Create your account'],
    ['/verify-email', 'Check your inbox!'],
    ['/finish-sign-up', 'Finish creating your account'],
    ['/product/9a1b2c3d', 'Product'],
    ['/checkout/address', 'Checking out needs an account'],
    ['/checkout/review', 'Checking out needs an account'],
    ['/checkout/result', 'Checking out needs an account'],
    ['/orders', 'Your orders live in your account'],
    ['/orders/6f3b2a10', 'Your orders live in your account'],
    ['/addresses', 'Addresses live in your account'],
    ['/addresses/edit', 'Addresses live in your account'],
    ['/closets/9a1b2c3d', 'Closets live in your account'],
    ['/closets/9a1b2c3d/share', 'Closets live in your account'],
    ['/filters', 'Filters'],
    ['/settings/delete-account', 'Delete account'],
    ['/about', 'About us'],
    ['/help', 'Help and support'],
    ['/diagnostics', 'Diagnostics'],
  ])('%s shows "%s"', async (url, title) => {
    await renderRouter(APP_DIR, { initialUrl: url });
    expect(await screen.findByRole('header', { name: title })).toBeTruthy();
  });

  it('a closet invite link opens the invite, for a guest too (P4b)', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/c/AbC_12-xyz' });
    expect(await screen.findByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('a product share link opens the product (P4b)', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/p/block-print-kurta--0b6f1c2e-3d4a-4b5c-8d9e-0f1a2b3c4d5e' });
    expect(await screen.findByRole('header', { name: 'Product' })).toBeTruthy();
    expect(screen).toHavePathname('/product/0b6f1c2e-3d4a-4b5c-8d9e-0f1a2b3c4d5e');
  });

  it('a product link without a product id says the link leads nowhere', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/p/block-print-kurta' });
    expect(await screen.findByRole('header', { name: 'Page not found' })).toBeTruthy();
  });

  it('an unknown link lands on the not-found screen instead of crashing', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/closet/old-legacy-link' });
    expect(await screen.findByRole('header', { name: 'Page not found' })).toBeTruthy();
  });
});
