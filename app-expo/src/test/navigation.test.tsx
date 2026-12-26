/** The app's navigation as in the design screens, through the real Expo Router tree. */
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen, within, type RenderRouterResult } from 'expo-router/testing-library';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import type { ComponentProps } from 'react';
import { Pressable, Text } from 'react-native';

import type * as ClosetsFeature from '../features/closets';
import type * as OrdersFeature from '../features/orders';
import type * as StoresFeature from '../features/stores';
import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';
import type { SessionState } from '../session/domain/session';
import type * as SessionProviderModule from '../session/SessionProvider';
import { findDiscover } from './discover';

const APP_DIR = join(__dirname, '..', 'app');

/**
 * The session the routes see. Null: the app's own, which ends in `error` since no Core answers here.
 * A case that needs a guest or a customer sets one; the real session still runs underneath.
 */
let mockSession: SessionState | null = null;
/** Null: the app's own sign-out. A case that needs to hold it sets one. */
let mockSignOut: (() => Promise<void>) | null = null;
/** An order is open: Delete my account says so instead of deleting. */
let mockOpenOrder = false;
jest.mock('../session/SessionProvider', () => {
  const actual = jest.requireActual<typeof SessionProviderModule>('../session/SessionProvider');
  return {
    ...actual,
    useSessionState: () => {
      const real = actual.useSessionState();
      return mockSession ?? real;
    },
    useAccountActions: () => {
      const real = actual.useAccountActions();
      if (mockOpenOrder) {
        return {
          ...real,
          deletionMethod: () => ({ kind: 'password' as const, email: 'riya@example.com' }),
          deletionBlock: async () => 'open_orders' as const,
        };
      }
      return mockSignOut ? { ...real, signOut: mockSignOut } : real;
    },
  };
});

/**
 * The closets' screens and the order list load from Core, which these tests do not run. What is
 * checked here is where the routes' callbacks lead, so each screen stands in as buttons that call
 * them; the screens themselves are tested in their features.
 */
jest.mock('../features/closets', () => ({
  ...jest.requireActual<typeof ClosetsFeature>('../features/closets'),
  ClosetsScreen: ({ onOpen }: ComponentProps<typeof ClosetsFeature.ClosetsScreen>) =>
    mockButtons([['Open closet', () => onOpen('c1')]]),
  ClosetDetailScreen: ({
    onOpenPiece,
    onAddedToBag,
    onDeleted,
  }: ComponentProps<typeof ClosetsFeature.ClosetDetailScreen>) =>
    mockButtons([
      ['Open piece', () => onOpenPiece('p1')],
      ['Closet: added to bag', onAddedToBag],
      ['Closet: deleted', onDeleted],
    ]),
  ClosetPieceScreen: ({ onAddedToBag }: ComponentProps<typeof ClosetsFeature.ClosetPieceScreen>) =>
    mockButtons([['Piece: added to bag', onAddedToBag]]),
  ClosetJoinScreen: ({ onClose }: ComponentProps<typeof ClosetsFeature.ClosetJoinScreen>) =>
    mockButtons([['Invite: close', onClose]]),
}));
jest.mock('../features/orders', () => ({
  ...jest.requireActual<typeof OrdersFeature>('../features/orders'),
  OrderListScreen: ({ onStartSwiping }: ComponentProps<typeof OrdersFeature.OrderListScreen>) =>
    mockButtons([['Orders: start swiping', onStartSwiping]]),
}));

jest.mock('../features/stores', () => ({
  ...jest.requireActual<typeof StoresFeature>('../features/stores'),
  StoresScreen: ({ onOpenStore }: ComponentProps<typeof StoresFeature.StoresScreen>) =>
    mockButtons([
      ['Open Zara', () => onOpenStore({ kind: 'LABEL', id: 'Zara', name: 'Zara' })],
      ['Open Mango', () => onOpenStore({ kind: 'LABEL', id: 'Mango', name: 'Mango' })],
    ]),
}));

function mockButtons(buttons: [label: string, onPress: () => void][]) {
  return (
    <>
      {buttons.map(([label, onPress]) => (
        <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}>
          <Text>{label}</Text>
        </Pressable>
      ))}
    </>
  );
}

const CUSTOMER: SessionState = { status: 'customer', uid: 'customer-1' };

/**
 * The root stack's routes, by name (under Expo Router's own `__root` container): a second '(tabs)'
 * would be a second tab bar and Discover deck.
 */
function rootRoutes(app: RenderRouterResult): string[] {
  const root = app.getRouterState()?.routes.find((route) => route.name === '__root');
  return root?.state?.routes.map((route) => route.name) ?? [];
}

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
  // A device that has done onboarding and the swipe lesson: Welcome's Start goes straight to Discover.
  const prefs = openPrefs();
  prefs.setBoolean(PREF_KEYS.onboardingDone, true);
  prefs.setBoolean(PREF_KEYS.swipeLessonDone, true);
}, 300_000);

const TAB_NAMES = ['Discover', 'Closets', 'Stores', 'Liked', 'Bag'];

describe('navigation', () => {
  it('has the five tabs of the design, in order, and no Profile tab', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await findDiscover();
    const tabs = TAB_NAMES.map((name) => screen.getByLabelText(new RegExp(`^${name}`)));
    expect(tabs).toHaveLength(5);
    expect(screen.queryByLabelText(/^Profile, tab/)).toBeNull();
  });

  it('a guest sees the profile icon in the Discover header, which opens Profile', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await findDiscover();
    expect(screen.queryByRole('button', { name: 'JOIN NOW' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Profile' }));
    expect(await screen.findByRole('header', { name: 'Profile' })).toBeTruthy();
  });

  it('the Closets tab shows a guest the designed gate', async () => {
    mockSession = { status: 'guest', uid: 'g1' };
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

/**
 * A screen over the tabs that leads to a tab goes back down to the one tab bar and picks the tab.
 * Pushing or replacing a tab path from it would stack a second tab bar, with its own Discover deck,
 * and Back would then land on the stale first one.
 */
describe('leaving a screen for a tab keeps one tab bar', () => {
  afterEach(() => {
    mockSession = null;
    mockSignOut = null;
    mockOpenOrder = false;
  });

  async function openCloset(): Promise<RenderRouterResult> {
    mockSession = CUSTOMER;
    const app = await renderRouter(APP_DIR, { initialUrl: '/closets' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Open closet' }));
    expect(screen).toHavePathname('/closets/c1');
    expect(rootRoutes(app)).toEqual(['(tabs)', 'closets/[id]']);
    return app;
  }

  it('Add to bag in a closet (S-24) opens the Bag tab under it', async () => {
    const app = await openCloset();
    await fireEvent.press(screen.getByRole('button', { name: 'Closet: added to bag' }));
    expect(screen).toHavePathname('/cart');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it('Add to bag on a closet piece (S-25) opens the Bag tab under it', async () => {
    const app = await openCloset();
    await fireEvent.press(screen.getByRole('button', { name: 'Open piece' }));
    expect(screen).toHavePathname('/closets/c1/piece/p1');
    await fireEvent.press(screen.getByRole('button', { name: 'Piece: added to bag' }));
    expect(screen).toHavePathname('/cart');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it('deleting a closet goes back to My Closets under it', async () => {
    const app = await openCloset();
    await fireEvent.press(screen.getByRole('button', { name: 'Closet: deleted' }));
    expect(screen).toHavePathname('/closets');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it('a guest who opens the delete dialog by link lands on Profile', async () => {
    const app = await renderRouter(APP_DIR, { initialUrl: '/settings/delete-account' });
    expect(await screen.findByRole('header', { name: 'Profile' })).toBeTruthy();
    expect(screen).toHavePathname('/profile');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it('Keep my account (S-43) goes back to Profile under it', async () => {
    mockSession = CUSTOMER;
    const app = await renderRouter(APP_DIR, { initialUrl: '/profile' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete my account' }));
    expect(await screen.findByRole('header', { name: 'Delete your account?' })).toBeTruthy();
    expect(rootRoutes(app)).toEqual(['(tabs)', 'settings/delete-account']);
    await fireEvent.press(screen.getByRole('button', { name: 'Keep my account' }));
    expect(screen).toHavePathname('/profile');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it('See your orders, from the delete dialog, takes its place, and Back lands on Profile', async () => {
    mockSession = CUSTOMER;
    mockOpenOrder = true;
    const app = await renderRouter(APP_DIR, { initialUrl: '/profile' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete my account' }));
    const dialog = within(await screen.findByTestId('delete-account'));
    await fireEvent.press(dialog.getByRole('button', { name: 'Delete my account' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'See your orders' }));
    expect(screen).toHavePathname('/orders');
    expect(rootRoutes(app)).toEqual(['(tabs)', 'orders/index']);
    await act(async () => router.back());
    expect(screen).toHavePathname('/profile');
  });

  it.each<[string, SessionState | null, string]>([
    ['a customer, to My Closets', CUSTOMER, '/closets'],
    ['a guest, to Discover', null, '/'],
  ])('closing an invite opened from a link takes %s (S-27)', async (_who, session, pathname) => {
    mockSession = session;
    const app = await renderRouter(APP_DIR, { initialUrl: '/c/AbC_12-xyz' });
    // The link opens with the tabs under it (the root layout's anchor).
    expect(rootRoutes(app)).toEqual(['(tabs)', 'c/[token]']);
    await fireEvent.press(await screen.findByRole('button', { name: 'Invite: close' }));
    expect(screen).toHavePathname(pathname);
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it("Help's How do closets work? opens the Closets tab under it", async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    const app = await renderRouter(APP_DIR, { initialUrl: '/profile' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Help and support' }));
    expect(await screen.findByRole('header', { name: 'Help and support' })).toBeTruthy();
    expect(rootRoutes(app)).toEqual(['(tabs)', 'help']);
    await fireEvent.press(screen.getByRole('button', { name: 'How do closets work?' }));
    expect(await screen.findByRole('header', { name: 'Closets live in your account' })).toBeTruthy();
    expect(screen).toHavePathname('/closets');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it('Filters (S-16) closed with nothing under it goes down to Discover', async () => {
    const app = await renderRouter(APP_DIR, { initialUrl: '/filters' });
    expect(await screen.findByRole('header', { name: 'Filters' })).toBeTruthy();
    expect(rootRoutes(app)).toEqual(['(tabs)', 'filters']);
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen).toHavePathname('/');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it('the Filters sheet (S-16) opens over the deck from a pill, and Back, the scrim and Show results each close it', async () => {
    const app = await renderRouter(APP_DIR, { initialUrl: '/' });
    await findDiscover();

    // Android's Back: one step down, to the deck it covered.
    await fireEvent.press(screen.getByRole('button', { name: 'Price' }));
    expect(await screen.findByRole('header', { name: 'Filters' })).toBeTruthy();
    expect(rootRoutes(app)).toEqual(['(tabs)', 'filters']);
    await act(() => router.back());
    expect(screen).toHavePathname('/');
    expect(rootRoutes(app)).toEqual(['(tabs)']);

    // A tap on the dimmed deck.
    await fireEvent.press(screen.getByRole('button', { name: 'Shops' }));
    expect(await screen.findByRole('header', { name: 'Filters' })).toBeTruthy();
    await fireEvent.press(screen.getByTestId('filters-scrim', { includeHiddenElements: true }));
    expect(screen).toHavePathname('/');
    expect(rootRoutes(app)).toEqual(['(tabs)']);

    // Show results, never a second tab bar.
    await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    expect(await screen.findByRole('header', { name: 'Filters' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Show results' }));
    expect(screen).toHavePathname('/');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it("Give your feedback's Back (S-41) with nothing under it goes down to Profile", async () => {
    const app = await renderRouter(APP_DIR, { initialUrl: '/feedback' });
    expect(await screen.findByRole('header', { name: 'Give your feedback' })).toBeTruthy();
    expect(rootRoutes(app)).toEqual(['(tabs)', 'feedback']);
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(screen).toHavePathname('/profile');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it('a store, then Stores, then another store shows that store (S-39)', async () => {
    const app = await renderRouter(APP_DIR, { initialUrl: '/store?kind=LABEL&id=Zara&name=Zara' });
    expect(await screen.findByRole('header', { name: 'Zara' })).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(/^Stores/));
    await fireEvent.press(await screen.findByRole('button', { name: 'Open Mango' }));
    expect(await screen.findByRole('header', { name: 'Mango' })).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Zara' })).toBeNull();
    expect(screen).toHavePathname('/store');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  it("MEN in a store's deck (S-39) goes to Discover on MEN", async () => {
    const app = await renderRouter(APP_DIR, { initialUrl: '/store?kind=LABEL&id=Zara&name=Zara' });
    expect(await screen.findByRole('header', { name: 'Zara' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: 'MEN' }));
    expect(screen).toHavePathname('/');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
    expect(await screen.findByRole('tab', { name: 'MEN', selected: true })).toBeTruthy();
    // Back to WOMEN, so the shared collection is as the other cases expect it.
    await fireEvent.press(screen.getByRole('tab', { name: 'WOMEN' }));
    expect(await screen.findByRole('tab', { name: 'WOMEN', selected: true })).toBeTruthy();
  });

  it("the Discover tab, read as selected in a store's deck (S-39), still goes to Discover", async () => {
    await renderRouter(APP_DIR, { initialUrl: '/store?kind=LABEL&id=Zara&name=Zara' });
    expect(await screen.findByRole('header', { name: 'Zara' })).toBeTruthy();
    expect(screen.getByLabelText(/^Discover/)).toBeSelected();
    await fireEvent.press(screen.getByLabelText(/^Discover/));
    expect(await findDiscover()).toBeTruthy();
    expect(screen).toHavePathname('/');
    expect(screen.getByLabelText(/^Discover/)).toBeSelected();
  });

  it("an empty order list's Start swiping opens Discover under it", async () => {
    mockSession = CUSTOMER;
    const app = await renderRouter(APP_DIR, { initialUrl: '/profile' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Your orders' }));
    expect(rootRoutes(app)).toEqual(['(tabs)', 'orders/index']);
    await fireEvent.press(await screen.findByRole('button', { name: 'Orders: start swiping' }));
    expect(screen).toHavePathname('/');
    expect(rootRoutes(app)).toEqual(['(tabs)']);
  });

  /** Profile's Sign out (S-40): it ends on Welcome with nothing under it, so Start swiping opens one tab bar. */
  describe('Sign out', () => {
    /** A customer on Profile whose sign-out runs until `finish` is called. */
    async function signOutPending(): Promise<{ app: RenderRouterResult; finish: () => Promise<void> }> {
      let resolve: () => void = () => undefined;
      mockSession = CUSTOMER;
      mockSignOut = jest.fn(
        () =>
          new Promise<void>((done) => {
            resolve = done;
          }),
      );
      const app = await renderRouter(APP_DIR, { initialUrl: '/profile' });
      await fireEvent.press(await screen.findByRole('button', { name: 'Sign out' }));
      expect(mockSignOut).toHaveBeenCalledTimes(1);
      const finish = async () => {
        // The sequence ends with a fresh guest.
        mockSession = null;
        await act(async () => resolve());
      };
      return { app, finish };
    }

    async function expectWelcomeAlone(app: RenderRouterResult): Promise<void> {
      expect(await screen.findByRole('button', { name: 'Start swiping' })).toBeTruthy();
      expect(screen).toHavePathname('/welcome');
      expect(rootRoutes(app)).toEqual(['(onboarding)']);
      // Start swiping opens one tab bar, not a second one over the old Profile.
      await fireEvent.press(screen.getByRole('button', { name: 'Start swiping' }));
      expect(await findDiscover()).toBeTruthy();
      expect(rootRoutes(app)).toEqual(['(tabs)']);
    }

    it('lands on Welcome with nothing under it', async () => {
      const { app, finish } = await signOutPending();
      expect(rootRoutes(app)).toEqual(['(tabs)']);
      await finish();
      await expectWelcomeAlone(app);
    });

    it('drops a page opened over the tabs while it ran', async () => {
      const { app, finish } = await signOutPending();
      // Another tab, or a link, can still open a page while the swipes are sent.
      await act(async () => router.push('/feedback'));
      expect(await screen.findByRole('header', { name: 'Give your feedback' })).toBeTruthy();
      expect(rootRoutes(app)).toEqual(['(tabs)', 'feedback']);
      await finish();
      await expectWelcomeAlone(app);
    });
  });
});
