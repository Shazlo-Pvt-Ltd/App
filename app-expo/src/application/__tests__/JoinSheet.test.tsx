import { act, render } from '@testing-library/react-native';
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import type { ReactNode } from 'react';
import { Pressable, Text } from 'react-native';

import { initI18n } from '../../lib/i18n';
import type { GoogleOutcome } from '../../session/signUpActions';
import {
  diffColours,
  findLightOnlyColours,
  lightColors,
  SchemeProvider,
  styleOf,
  type HostTree,
} from '../../test/theme';
import type { ColorScheme } from '../../ui';
import { JoinSheetProvider, useJoinSheet } from '../JoinSheet';
import { ThemedNavigation } from '../ThemedNavigation';

const mockContinueWithGoogle = jest.fn<Promise<GoogleOutcome>, []>();

jest.mock('../../session/SessionProvider', () => ({
  useSignUpActions: () => ({ continueWithGoogle: mockContinueWithGoogle }),
}));

beforeAll(() => {
  initI18n();
});

beforeEach(() => {
  mockContinueWithGoogle.mockReset();
});

/** A screen that stops a guest, as Discover or a gate does, and opens the sheet. */
function Deck() {
  const joinSheet = useJoinSheet();
  return (
    <>
      <Text>The deck</Text>
      <Pressable accessibilityRole="button" onPress={joinSheet.open}>
        <Text>Swipe up</Text>
      </Pressable>
    </>
  );
}

const routes = {
  _layout: () => (
    <JoinSheetProvider>
      <Stack />
    </JoinSheetProvider>
  ),
  index: Deck,
  'sign-up': () => <Text>Sign-up screen</Text>,
  'sign-in': () => <Text>Sign in screen</Text>,
  'finish-sign-up': () => <Text>Finish sign-up screen</Text>,
};

const TITLE = { name: 'Join Shazlo to shop' };

async function openSheet() {
  await renderRouter(routes, { initialUrl: '/' });
  expect(screen.queryByRole('header', TITLE)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Swipe up' }));
}

const isOpen = () => screen.queryByRole('header', TITLE) !== null;
const google = () => screen.getByRole('button', { name: 'Continue with Google' });
const scrim = () => screen.getByTestId('join-sheet-scrim', { includeHiddenElements: true });

/** The Modal around the sheet, which receives Android's Back as `requestClose`. */
function modal(): ReturnType<typeof screen.getByTestId> {
  let node: ReturnType<typeof screen.getByTestId> | null = screen.getByTestId('join-sheet');
  while (node && node.type !== 'Modal') node = node.parent;
  if (!node) throw new Error('No Modal around the sheet');
  return node;
}

describe('the Join Shazlo sheet', () => {
  it('opens with its title, its reason and the four ways on', async () => {
    await openSheet();
    expect(screen.getByRole('header', TITLE)).toBeTruthy();
    expect(screen.getByLabelText('Join Shazlo to shop')).toBeTruthy();
    expect(
      screen.getByText(
        'A free account lets you add to your bag, save closets with friends and order. Your swipes so far come with you.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeTruthy();
    expect(google()).toBeTruthy();
    expect(screen.getByText('Have an account?')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Keep browsing' })).toBeTruthy();
  });

  it('is drawn as S-09: a navy 54 Create account, an outlined 52 Google button, an underlined Sign in', async () => {
    await openSheet();
    expect(screen.getByRole('button', { name: 'Create account' })).toHaveStyle({
      minHeight: 54,
      backgroundColor: lightColors.brand,
    });
    expect(google()).toHaveStyle({
      minHeight: 52,
      backgroundColor: lightColors.card,
      borderColor: lightColors.borderButton,
    });
    expect(screen.getByText('Sign in')).toHaveStyle({ textDecorationLine: 'underline' });
    expect(screen.getByRole('button', { name: 'Keep browsing' })).toHaveStyle({ minHeight: 48 });
  });

  it('Create account closes the sheet and opens sign-up', async () => {
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(screen).toHavePathname('/sign-up');
    expect(isOpen()).toBe(false);
  });

  it('Sign in closes the sheet and opens Sign in', async () => {
    await openSheet();
    await fireEvent.press(screen.getByRole('link', { name: 'Sign in' }));
    expect(screen).toHavePathname('/sign-in');
    expect(isOpen()).toBe(false);
  });

  it('Google, signed in: closes the sheet and stays where the person was', async () => {
    mockContinueWithGoogle.mockResolvedValue({ outcome: 'signed_in' });
    await openSheet();
    await fireEvent.press(google());
    expect(mockContinueWithGoogle).toHaveBeenCalledTimes(1);
    expect(isOpen()).toBe(false);
    expect(screen).toHavePathname('/');
    expect(screen.getByText('The deck')).toBeTruthy();
  });

  it('Google, a new account: closes the sheet and asks for its details', async () => {
    mockContinueWithGoogle.mockResolvedValue({ outcome: 'needs_details', firstName: 'Riya' });
    await openSheet();
    await fireEvent.press(google());
    expect(screen).toHavePathname('/finish-sign-up');
    expect(isOpen()).toBe(false);
  });

  it('Google, failed: shows why in the sheet and stays open', async () => {
    mockContinueWithGoogle.mockResolvedValue({ outcome: 'failed', failure: 'offline' });
    await openSheet();
    await fireEvent.press(google());
    expect(screen.getByRole('alert')).toHaveTextContent('No internet connection. Check it and try again.');
    expect(isOpen()).toBe(true);
    expect(screen).toHavePathname('/');
  });

  it('clears the message on the next try and when it opens again', async () => {
    mockContinueWithGoogle.mockResolvedValueOnce({ outcome: 'failed', failure: 'unknown' });
    mockContinueWithGoogle.mockResolvedValueOnce({ outcome: 'cancelled' });
    await openSheet();
    await fireEvent.press(google());
    expect(screen.getByRole('alert')).toHaveTextContent('Sign-up did not work. Try again.');
    await fireEvent.press(google());
    expect(screen.queryByRole('alert')).toBeNull();

    mockContinueWithGoogle.mockResolvedValueOnce({ outcome: 'failed', failure: 'unknown' });
    await fireEvent.press(google());
    await fireEvent.press(screen.getByRole('button', { name: 'Keep browsing' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Swipe up' }));
    expect(isOpen()).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Google, the picker closed: the sheet stays open, with no message', async () => {
    mockContinueWithGoogle.mockResolvedValue({ outcome: 'cancelled' });
    await openSheet();
    await fireEvent.press(google());
    expect(isOpen()).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen).toHavePathname('/');
  });

  it('Keep browsing closes the sheet', async () => {
    await openSheet();
    await fireEvent.press(screen.getByRole('button', { name: 'Keep browsing' }));
    expect(isOpen()).toBe(false);
    expect(screen).toHavePathname('/');
  });

  it("a tap on the scrim and Android's Back close the sheet", async () => {
    await openSheet();
    await fireEvent.press(scrim());
    expect(isOpen()).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Swipe up' }));
    await fireEvent(modal(), 'requestClose');
    expect(isOpen()).toBe(false);
  });

  it('while Google is in flight, ignores the scrim, Back and every other action', async () => {
    let finish: (outcome: GoogleOutcome) => void = () => undefined;
    mockContinueWithGoogle.mockReturnValue(
      new Promise<GoogleOutcome>((resolve) => {
        finish = resolve;
      }),
    );
    await openSheet();
    await fireEvent.press(google());
    expect(google()).toBeBusy();

    await fireEvent.press(scrim());
    await fireEvent(modal(), 'requestClose');
    expect(isOpen()).toBe(true);
    for (const target of [
      screen.getByRole('button', { name: 'Keep browsing' }),
      screen.getByRole('button', { name: 'Create account' }),
      screen.getByRole('link', { name: 'Sign in' }),
    ]) {
      expect(target).toBeDisabled();
      await fireEvent.press(target);
    }
    expect(isOpen()).toBe(true);
    expect(screen).toHavePathname('/');

    await act(async () => finish({ outcome: 'cancelled' }));
    expect(google()).not.toBeBusy();
    await fireEvent.press(scrim());
    expect(isOpen()).toBe(false);
  });

  it('cannot be opened outside its provider', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(render(<Deck />)).rejects.toThrow('useJoinSheet must be used inside JoinSheetProvider');
    spy.mockRestore();
  });
});

/** The app's shell around the sheet, as in app/_layout.tsx: the theme, then the sheet, then the navigator. */
function Shell({ scheme, children }: { scheme: ColorScheme; children: ReactNode }) {
  return (
    <SchemeProvider scheme={scheme}>
      <JoinSheetProvider>
        <ThemedNavigation setRootBackground={() => undefined}>{children}</ThemedNavigation>
      </JoinSheetProvider>
    </SchemeProvider>
  );
}

const routesIn = (scheme: ColorScheme) => ({
  ...routes,
  _layout: () => (
    <Shell scheme={scheme}>
      <Stack />
    </Shell>
  ),
});

/** Renders the app in a scheme, opens the sheet and returns the whole host tree. */
async function openSheetIn(scheme: ColorScheme) {
  const result = await renderRouter(routesIn(scheme), { initialUrl: '/' });
  await fireEvent.press(screen.getByRole('button', { name: 'Swipe up' }));
  expect(isOpen()).toBe(true);
  return result;
}

describe('the Join Shazlo sheet in dark (S-09 Phase C values)', () => {
  it('draws the scrim, the sheet, the grabber and the icon circle dark', async () => {
    await openSheetIn('dark');
    expect(styleOf(scrim()).backgroundColor).toBe('rgba(0, 0, 0, 0.6)');
    const sheet = screen.getByTestId('join-sheet');
    expect(sheet).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(sheet.children[0]).toHaveStyle({ width: 40, height: 5, backgroundColor: '#4A3F37' });
    expect(screen.getByTestId('join-sheet-circle')).toHaveStyle({ width: 72, height: 72, backgroundColor: '#241D19' });
    expect(screen.getByTestId('join-sheet-bag', { includeHiddenElements: true })).toHaveStyle({ tintColor: '#FFFCE3' });
  });

  it('draws the title Paper, the reason #D9CFC2, an amber Create account and a dark outlined Google', async () => {
    await openSheetIn('dark');
    expect(screen.getByRole('header', TITLE)).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText(/A free account lets you add to your bag/)).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByRole('button', { name: 'Create account' })).toHaveStyle({
      minHeight: 54,
      backgroundColor: '#FAB62A',
    });
    expect(screen.getByText('Create account')).toHaveStyle({ color: '#17120E' });
    expect(google()).toHaveStyle({ minHeight: 52, backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(screen.getByText('Continue with Google')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Sign in')).toHaveStyle({ color: '#FFFCE3', textDecorationLine: 'underline' });
    expect(screen.getByText('Keep browsing')).toHaveStyle({ color: '#FFFCE3' });
  });

  it('shows a failure in the dark danger text colour', async () => {
    mockContinueWithGoogle.mockResolvedValue({ outcome: 'failed', failure: 'offline' });
    await openSheetIn('dark');
    await fireEvent.press(google());
    expect(screen.getByRole('alert')).toHaveStyle({ color: '#FFB08A' });
  });

  it('keeps no light colour: nothing light-only, and nothing the same as in light', async () => {
    mockContinueWithGoogle.mockResolvedValue({ outcome: 'failed', failure: 'offline' });
    const capture = async (scheme: ColorScheme) => {
      const result = await openSheetIn(scheme);
      await fireEvent.press(google());
      const tree = result.toJSON() as HostTree;
      await result.unmount();
      return tree;
    };
    const light = await capture('light');
    const dark = await capture('dark');
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(diffColours(light, dark)).toEqual([]);
  });
});
