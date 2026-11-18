/** Every MVP route resolves to its screen through the real Expo Router tree. Kept outside src/app, where every file is a route. */
import { renderRouter, screen } from 'expo-router/testing-library';
import { join } from 'path';

const APP_DIR = join(__dirname, '..', 'app');

// Each case mounts the whole app (router, Apollo, Sentry); the first pays the cold module load.
jest.setTimeout(30_000);

describe('route tree', () => {
  it.each([
    ['/', 'Discover'],
    ['/liked', 'Liked'],
    ['/cart', 'Your bag'],
    ['/profile', 'Profile'],
    ['/welcome', 'Welcome to Shazlo'],
    ['/sign-in', 'Sign in'],
    ['/sign-up', 'Join Shazlo'],
    ['/verify-email', 'Check your email'],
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
