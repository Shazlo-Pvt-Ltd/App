/** Every MVP route resolves to its screen through the real Expo Router tree. Kept outside src/app, where every file is a route. */
import { renderRouter, screen } from 'expo-router/testing-library';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';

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
  }, 300_000);

  it.each([
    ['/', 'Discover'],
    ['/liked', 'Liked'],
    ['/cart', 'Your bag'],
    ['/profile', 'Profile'],
    ['/welcome', 'Welcome to Shazlo'],
    ['/sign-in', 'Sign in to Shazlo'],
    ['/sign-up', 'Create your account'],
    ['/verify-email', 'Check your inbox!'],
    ['/finish-sign-up', 'Finish creating your account'],
    ['/product/9a1b2c3d', 'Product'],
    ['/checkout/address', 'Delivery address'],
    ['/checkout/review', 'Review your order'],
    ['/checkout/result', 'Order placed'],
    ['/orders', 'Your orders'],
    ['/orders/6f3b2a10', 'Order'],
    ['/addresses', 'Addresses'],
    ['/addresses/edit', 'Address'],
    ['/settings/delete-account', 'Delete account'],
    ['/diagnostics', 'Diagnostics'],
  ])('%s shows "%s"', async (url, title) => {
    await renderRouter(APP_DIR, { initialUrl: url });
    expect(await screen.findByRole('header', { name: title })).toBeTruthy();
  });

  it('an unknown link lands on the not-found screen instead of crashing', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/closet/old-legacy-link' });
    expect(await screen.findByRole('header', { name: 'Page not found' })).toBeTruthy();
  });
});
