import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Text } from 'react-native';

import { initI18n } from '../../lib/i18n';
import type { SessionState } from '../../session/domain/session';
import { RequireAccount } from '../RequireAccount';

let mockState: SessionState;

jest.mock('../../session/SessionProvider', () => ({
  useSessionState: () => mockState,
}));

beforeAll(() => {
  initI18n();
});

const routes = {
  _layout: () => <Stack />,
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
    ['error', { status: 'error', failure: 'offline' }],
  ])('shows a %s the join gate instead, never the screen', async (_name, state) => {
    mockState = state;
    await openBag();
    expect(screen.getByRole('header', { name: 'Your bag lives in your account' })).toBeTruthy();
    expect(screen.queryByText('The bag itself')).toBeNull();
  });

  it('JOIN NOW opens Create an account', async () => {
    mockState = { status: 'guest', uid: 'g1' };
    await openBag();
    await fireEvent.press(screen.getByRole('button', { name: 'JOIN NOW' }));
    expect(screen).toHavePathname('/sign-up');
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
