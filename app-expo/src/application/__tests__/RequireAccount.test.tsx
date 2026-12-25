import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { initI18n } from '../../lib/i18n';
import type { SessionState } from '../../session/domain/session';
import {
  diffColours,
  findLightOnlyColours,
  lightColors,
  SchemeProvider,
  styleOf,
  type HostTree,
} from '../../test/theme';
import type { ColorScheme } from '../../ui';
import { JoinSheetProvider } from '../JoinSheet';
import { RequireAccount } from '../RequireAccount';
import { ThemedNavigation } from '../ThemedNavigation';

let mockState: SessionState;
const mockRetrySession = jest.fn();

jest.mock('../../session/SessionProvider', () => ({
  useSessionState: () => mockState,
  useRetrySession: () => mockRetrySession,
  useSignUpActions: () => ({ continueWithGoogle: jest.fn() }),
}));

beforeAll(() => {
  initI18n();
});

const routes = {
  _layout: () => (
    <JoinSheetProvider>
      <Stack />
    </JoinSheetProvider>
  ),
  cart: () => (
    <RequireAccount area="bag">
      <Text accessibilityRole="header">The bag itself</Text>
    </RequireAccount>
  ),
  'sign-up': () => <Text>Sign-up screen</Text>,
  'sign-in': () => <Text>Sign in screen</Text>,
};

const openBag = () => renderRouter(routes, { initialUrl: '/cart' });

describe('RequireAccount', () => {
  it('shows the screen to a customer', async () => {
    mockState = { status: 'customer', uid: 'u1' };
    await openBag();
    expect(screen.getByRole('header', { name: 'The bag itself' })).toBeTruthy();
  });

  it.each<[string, SessionState]>([
    ['guest', { status: 'guest', uid: 'g1' }],
    ['upgrading', { status: 'upgrading', uid: 'g1' }],
  ])('shows a %s the join gate instead, never the screen', async (_name, state) => {
    mockState = state;
    await openBag();
    expect(screen.getByRole('header', { name: 'Your bag lives in your account' })).toBeTruthy();
    expect(screen.queryByText('The bag itself')).toBeNull();
  });

  // The phone may hold a signed-in customer then: asking them to join would read as signed out.
  it.each([
    ['offline', 'You are offline'],
    ['service_unavailable', 'Could not connect to Shazlo'],
  ] as const)(
    'when the session could not start (%s), says so and offers Try again, not the gate',
    async (failure, title) => {
      mockRetrySession.mockClear();
      mockState = { status: 'error', failure };
      await openBag();
      expect(screen.getByRole('header', { name: title })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Join Shazlo' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'I have an account' })).toBeNull();
      expect(screen.queryByText('The bag itself')).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
      expect(mockRetrySession).toHaveBeenCalledTimes(1);
    },
  );

  it('Join Shazlo opens the Join sheet, whose Create account opens sign-up', async () => {
    mockState = { status: 'guest', uid: 'g1' };
    await openBag();
    expect(screen.queryByRole('button', { name: 'JOIN NOW' })).toBeNull();
    // The navy main button, not the old gold gradient.
    expect(screen.getByRole('button', { name: 'Join Shazlo' })).toHaveStyle({
      minHeight: 54,
      backgroundColor: lightColors.brand,
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Join Shazlo' }));
    expect(screen.getByRole('header', { name: 'Join Shazlo to shop' })).toBeTruthy();
    expect(screen).toHavePathname('/cart');

    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(screen).toHavePathname('/sign-up');
    expect(screen.queryByRole('header', { name: 'Join Shazlo to shop' })).toBeNull();
  });

  it('"I have an account" opens Sign in', async () => {
    mockState = { status: 'guest', uid: 'g1' };
    await openBag();
    await fireEvent.press(screen.getByRole('link', { name: 'I have an account' }));
    expect(screen).toHavePathname('/sign-in');
  });

  it.each<[string, SessionState]>([
    ['starting', { status: 'initializing' }],
    ['leaving', { status: 'leaving', uid: 'u1', reason: 'sign_out' }],
  ])('waits while the session is %s: neither the gate nor the screen', async (_name, state) => {
    mockState = state;
    await openBag();
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(screen.queryByText('The bag itself')).toBeNull();
    expect(screen.queryByText('Your bag lives in your account')).toBeNull();
  });
});

type Node = ReturnType<typeof screen.getByRole>;

/** The nearest node at or above `node` that paints a background: the gate's or the Screen's root. */
function paintedRoot(node: Node): Node {
  let current: Node | null = node;
  while (current && styleOf(current).backgroundColor === undefined) current = current.parent;
  if (!current) throw new Error('Nothing above paints a background');
  return current;
}

/** The app's shell, as in app/_layout.tsx: the theme, then the sheet, then the navigator. */
const routesIn = (scheme: ColorScheme) => ({
  ...routes,
  _layout: () => (
    <SchemeProvider scheme={scheme}>
      <JoinSheetProvider>
        <ThemedNavigation setRootBackground={() => undefined}>
          <Stack />
        </ThemedNavigation>
      </JoinSheetProvider>
    </SchemeProvider>
  ),
});

const openBagIn = (scheme: ColorScheme) => renderRouter(routesIn(scheme), { initialUrl: '/cart' });

/** The host trees of the bag route in light and in dark. */
async function bothThemes() {
  const capture = async (scheme: ColorScheme) => {
    const result = await openBagIn(scheme);
    const tree = result.toJSON() as HostTree;
    await result.unmount();
    return tree;
  };
  const light = await capture('light');
  return { light, dark: await capture('dark') };
}

describe('RequireAccount in dark', () => {
  it('draws the join gate on the ink screen (#0E0B09) with an amber Join Shazlo', async () => {
    mockState = { status: 'guest', uid: 'g1' };
    await openBagIn('dark');
    const title = screen.getByRole('header', { name: 'Your bag lives in your account' });
    expect(title).toHaveStyle({ color: '#FFFCE3' });
    expect(styleOf(paintedRoot(title)).backgroundColor).toBe('#0E0B09');
    expect(screen.getByRole('button', { name: 'Join Shazlo' })).toHaveStyle({ backgroundColor: '#FAB62A' });
  });

  it('keeps the light gate white', async () => {
    mockState = { status: 'guest', uid: 'g1' };
    await openBagIn('light');
    const title = screen.getByRole('header', { name: 'Your bag lives in your account' });
    expect(styleOf(paintedRoot(title)).backgroundColor).toBe('#FFFFFF');
  });

  it('spins amber (#FAB62A) on the ink screen while the session starts, navy in light', async () => {
    mockState = { status: 'initializing' };
    const dark = await openBagIn('dark');
    const spinner = screen.getByLabelText('Loading');
    expect(spinner.props.color).toBe('#FAB62A');
    expect(styleOf(paintedRoot(spinner)).backgroundColor).toBe('#0E0B09');
    await dark.unmount();

    await openBagIn('light');
    expect(screen.getByLabelText('Loading').props.color).toBe(lightColors.brand);
  });

  it.each<[string, SessionState]>([
    ['the join gate', { status: 'guest', uid: 'g1' }],
    ['the loading state', { status: 'initializing' }],
  ])('%s keeps no light colour: nothing light-only, and nothing the same as in light', async (_name, state) => {
    mockState = state;
    const { light, dark } = await bothThemes();
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(diffColours(light, dark)).toEqual([]);
  });
});
