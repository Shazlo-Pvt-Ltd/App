import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import type { AccountActions, SignInOutcome } from '../../../session/accountActions';
import type { SessionState } from '../../../session/domain/session';
import {
  findLightOnlyColours,
  findUnchangedColours,
  mockSystemScheme,
  renderInScheme,
  renderWithAppearance,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { fontFamily } from '../../../ui';
import { ProfileScreen, type ProfileScreenProps } from '../screens/ProfileScreen';

let mockState: SessionState;
let mockActions: AccountActions;

jest.mock('../../../session/SessionProvider', () => ({
  useSessionState: () => mockState,
  useAccountActions: () => mockActions,
}));

let mockSummary: { firstName: string; email: string | null; addressCount: number } | null = null;

jest.mock('../api/profile', () => ({
  useProfileSummary: (isCustomer: boolean) => (isCustomer ? mockSummary : null),
}));

beforeAll(() => {
  initI18n();
});

/** Every host node of a tree, parents first. */
function hostNodes(tree: HostTree): HostNode[] {
  const roots = tree === null ? [] : Array.isArray(tree) ? tree : [tree];
  return roots.flatMap((node) => [
    node,
    ...hostNodes((node.children ?? []).filter((child): child is HostNode => typeof child !== 'string')),
  ]);
}

function actionsReturning(outcome: SignInOutcome): AccountActions {
  return {
    signInWithEmail: jest.fn(async () => outcome),
    sendPasswordReset: jest.fn(async () => 'sent' as const),
    signOut: jest.fn(async () => undefined),
    deletionMethod: jest.fn(() => null),
    deletionBlock: jest.fn(async () => null),
    deleteAccount: jest.fn(),
  };
}

let openURL: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  mockState = { status: 'guest', uid: 'g1' };
  mockActions = actionsReturning({ outcome: 'signed_in' });
});

describe('ProfileScreen', () => {
  const handlers = {
    onSignIn: jest.fn(),
    onJoin: jest.fn(),
    onOrders: jest.fn(),
    onAddresses: jest.fn(),
    onFeedback: jest.fn(),
    onAbout: jest.fn(),
    onHelp: jest.fn(),
    onDeleteAccount: jest.fn(),
    onSignedOut: jest.fn(),
    onRetrySession: jest.fn(),
  };
  const open = (extra: Partial<ProfileScreenProps> = {}) => render(<ProfileScreen {...handlers} {...extra} />);
  const rowNames = () =>
    within(screen.getByLabelText('Account'))
      .getAllByRole('button')
      .map((row) => row.props.accessibilityLabel as string);

  beforeEach(() => {
    mockSummary = { firstName: 'Riya', email: 'riya.shah@example.com', addressCount: 2 };
  });

  it("shows a customer's one-letter initial, first name and email, with no visible title", async () => {
    mockState = { status: 'customer', uid: 'u1' };
    await open();
    // One initial until Core has last names (core-asks P2 #7). The avatar is decoration for screen readers.
    expect(screen.getByText('R', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText('RI', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('Riya')).toBeTruthy();
    expect(screen.getByText('riya.shah@example.com')).toBeTruthy();
    // Screen readers still start on a Profile heading, which is not drawn.
    const header = screen.getByRole('header', { name: 'Profile' });
    expect(header).toHaveStyle({ opacity: 0, position: 'absolute' });
    expect(screen.getAllByRole('header')).toHaveLength(1);
  });

  it('never shows a guest view while the session could not start: it says so and offers Try again', async () => {
    mockState = { status: 'error', failure: 'offline' };
    await open();
    expect(screen.getByRole('header', { name: 'You are offline' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join Shazlo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'I have an account' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(handlers.onRetrySession).toHaveBeenCalledTimes(1);

    // While the start runs, it waits rather than asking anyone to join.
    mockState = { status: 'initializing' };
    await screen.rerender(<ProfileScreen {...handlers} />);
    expect(screen.getByLabelText('Loading')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join Shazlo' })).toBeNull();
  });

  it('lists the six rows of the design, in order, with Appearance after Addresses', async () => {
    mockState = { status: 'customer', uid: 'u1' };
    await open();
    expect(rowNames()).toEqual([
      'Your orders',
      'Addresses, 2 saved',
      'Appearance, System',
      'Give your feedback',
      'About us',
      'Help and support',
      'Terms and privacy',
    ]);
  });

  it('opens each row', async () => {
    mockState = { status: 'customer', uid: 'u1' };
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Your orders' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Addresses, 2 saved' }));
    await fireEvent.press(screen.getByRole('button', { name: 'About us' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Help and support' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Delete my account' }));
    expect(handlers.onOrders).toHaveBeenCalledTimes(1);
    expect(handlers.onAddresses).toHaveBeenCalledTimes(1);
    expect(handlers.onAbout).toHaveBeenCalledTimes(1);
    expect(handlers.onHelp).toHaveBeenCalledTimes(1);
    expect(handlers.onDeleteAccount).toHaveBeenCalledTimes(1);
  });

  it('Give your feedback goes to onFeedback (S-41)', async () => {
    mockState = { status: 'customer', uid: 'u1' };
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Give your feedback' }));
    expect(handlers.onFeedback).toHaveBeenCalledTimes(1);
    expect(openURL).not.toHaveBeenCalled();
  });

  it('Terms and privacy opens a sheet whose links open the terms and the privacy policy', async () => {
    await open();
    expect(screen.queryByTestId('terms-sheet')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Terms and privacy' }));
    const sheet = screen.getByTestId('terms-sheet');
    expect(within(sheet).getByRole('header', { name: 'Terms and privacy' })).toBeTruthy();
    await fireEvent.press(within(sheet).getByRole('link', { name: 'Terms of Service' }));
    expect(openURL).toHaveBeenLastCalledWith('https://shazlo.store/terms');
    // Opening a page closes the sheet.
    expect(screen.queryByTestId('terms-sheet')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Terms and privacy' }));
    await fireEvent.press(screen.getByRole('link', { name: 'Privacy Policy' }));
    expect(openURL).toHaveBeenLastCalledWith('https://shazlo.store/privacy');
    expect(openURL).toHaveBeenCalledTimes(2);
  });

  it('the Terms and privacy sheet closes from its scrim', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Terms and privacy' }));
    await fireEvent.press(screen.getByTestId('terms-sheet-scrim', { includeHiddenElements: true }));
    expect(screen.queryByTestId('terms-sheet')).toBeNull();
    expect(openURL).not.toHaveBeenCalled();
  });

  it('Sign out runs the sign-out sequence, then reports it once it has finished', async () => {
    mockState = { status: 'customer', uid: 'u1' };
    let finish: () => void = () => undefined;
    mockActions.signOut = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await open();
    expect(screen.queryByRole('button', { name: 'Join Shazlo' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(mockActions.signOut).toHaveBeenCalledTimes(1);
    // Sending the swipes and booting a fresh guest takes a while; the button is busy meanwhile.
    expect(handlers.onSignedOut).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeBusy();

    // The session leaves the account, then boots a guest, before the sequence resolves.
    mockState = { status: 'guest', uid: 'g2' };
    await screen.rerender(<ProfileScreen {...handlers} />);
    // The screen keeps what it showed until the route replaces it: no guest view flashes.
    expect(screen.getByText('Riya')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join Shazlo' })).toBeNull();

    await act(async () => finish());
    await waitFor(() => expect(handlers.onSignedOut).toHaveBeenCalledTimes(1));
  });

  it('the rows do not open while signing out', async () => {
    // A page opened now would sit over the tabs, and the route's move to Welcome would replace it
    // instead of the tabs: Start would then stack a second tab bar.
    mockState = { status: 'customer', uid: 'u1' };
    let finish: () => void = () => undefined;
    mockActions.signOut = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeBusy();

    const rows = within(screen.getByLabelText('Account')).getAllByRole('button');
    expect(rows).toHaveLength(7);
    for (const row of rows) {
      expect(row).toBeDisabled();
      await fireEvent.press(row);
    }
    expect(handlers.onOrders).not.toHaveBeenCalled();
    expect(handlers.onAddresses).not.toHaveBeenCalled();
    expect(handlers.onFeedback).not.toHaveBeenCalled();
    expect(handlers.onAbout).not.toHaveBeenCalled();
    expect(handlers.onHelp).not.toHaveBeenCalled();
    expect(screen.queryByTestId('terms-sheet')).toBeNull();
    expect(screen.queryByTestId('appearance-sheet')).toBeNull();

    // Still so once the session has left the account and a guest is booting.
    mockState = { status: 'initializing' };
    await screen.rerender(<ProfileScreen {...handlers} />);
    for (const row of within(screen.getByLabelText('Account')).getAllByRole('button')) expect(row).toBeDisabled();

    await act(async () => finish());
    await waitFor(() => expect(handlers.onSignedOut).toHaveBeenCalledTimes(1));
  });

  it('stays on Profile, ready to try again, if the sign-out sequence throws', async () => {
    mockState = { status: 'customer', uid: 'u1' };
    mockActions.signOut = jest.fn(async () => {
      throw new Error('boom');
    });
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sign out' })).not.toBeBusy());
    expect(handlers.onSignedOut).not.toHaveBeenCalled();
    // The rows open again.
    await fireEvent.press(screen.getByRole('button', { name: 'Give your feedback' }));
    expect(handlers.onFeedback).toHaveBeenCalledTimes(1);
  });

  it('cannot start a second sign-out while leaving', async () => {
    mockState = { status: 'leaving', uid: 'u1', reason: 'sign_out' };
    await open();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeDisabled();
    for (const row of within(screen.getByLabelText('Account')).getAllByRole('button')) expect(row).toBeDisabled();
  });

  it('a guest gets Join Shazlo (calls onJoin) and I have an account, not Sign out or Delete', async () => {
    mockState = { status: 'guest', uid: 'g1' };
    await open();
    expect(screen.getByRole('header', { name: 'Profile' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Join Shazlo' }));
    await fireEvent.press(screen.getByRole('button', { name: 'I have an account' }));
    expect(handlers.onJoin).toHaveBeenCalledTimes(1);
    expect(handlers.onSignIn).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('JOIN NOW')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Your orders' })).toBeTruthy();
    expect(rowNames()).toHaveLength(7);
  });

  it('a customer gets no Join Shazlo and no I have an account', async () => {
    mockState = { status: 'customer', uid: 'u1' };
    await open();
    expect(screen.queryByRole('button', { name: 'Join Shazlo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'I have an account' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  });

  it('shows the app version at the bottom, in the mono type', async () => {
    mockState = { status: 'guest', uid: 'g1' };
    await open();
    expect(screen.getByText('Shazlo 4.0.0')).toHaveStyle({ fontFamily: fontFamily.mono, fontSize: 12 });
  });
});

describe('ProfileScreen in dark (S-40)', () => {
  const handlers = {
    onSignIn: jest.fn(),
    onJoin: jest.fn(),
    onOrders: jest.fn(),
    onAddresses: jest.fn(),
    onFeedback: jest.fn(),
    onAbout: jest.fn(),
    onHelp: jest.fn(),
    onDeleteAccount: jest.fn(),
    onSignedOut: jest.fn(),
    onRetrySession: jest.fn(),
  };
  const ui = <ProfileScreen {...handlers} />;

  beforeEach(() => {
    mockSummary = { firstName: 'Riya', email: 'riya.shah@example.com', addressCount: 2 };
  });

  it("draws a customer's Profile in ink and paper", async () => {
    mockState = { status: 'customer', uid: 'u1' };
    const result = await renderInScheme(ui, 'dark');
    const tree = result.toJSON() as HostTree;
    expect(styleOf(hostNodes(tree)[0] as HostNode).backgroundColor).toBe('#0E0B09');

    expect(screen.getByLabelText('Account')).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#2E2622' });
    expect(screen.getByRole('button', { name: 'Your orders' })).toHaveStyle({ borderBottomColor: '#2E2622' });
    expect(screen.getByText('Your orders')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('riya.shah@example.com')).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('2 saved')).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('Shazlo 4.0.0')).toHaveStyle({ color: '#B5AA9C' });

    // The avatar is amber with ink initials.
    const avatar = hostNodes(tree).find((node) => styleOf(node).width === 56 && styleOf(node).height === 56);
    expect(avatar && styleOf(avatar).backgroundColor).toBe('#FAB62A');
    expect(screen.getByText('R', { includeHiddenElements: true })).toHaveStyle({ color: '#17120E' });

    expect(screen.getByRole('button', { name: 'Sign out' })).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });
    expect(within(screen.getByRole('button', { name: 'Sign out' })).getByText('Sign out')).toHaveStyle({
      color: '#FFFCE3',
    });
    expect(screen.getByText('Delete my account')).toHaveStyle({ color: '#FFB08A' });
    expect(findLightOnlyColours(tree)).toEqual([]);
  });

  it("changes every colour a customer's Profile draws", async () => {
    mockState = { status: 'customer', uid: 'u1' };
    expect(await findUnchangedColours(ui)).toEqual([]);
  });

  it("changes every colour a guest's Profile draws", async () => {
    mockState = { status: 'guest', uid: 'g1' };
    const result = await renderInScheme(ui, 'dark');
    expect(screen.getByRole('button', { name: 'Join Shazlo' })).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    await result.unmount();
    expect(await findUnchangedColours(ui)).toEqual([]);
  });

  it('draws the Terms and privacy sheet in ink and paper', async () => {
    mockState = { status: 'customer', uid: 'u1' };
    await renderInScheme(ui, 'dark');
    await fireEvent.press(screen.getByRole('button', { name: 'Terms and privacy' }));
    const sheet = screen.getByTestId('terms-sheet');
    const terms = within(sheet).getByRole('link', { name: 'Terms of Service' });
    expect(terms).toHaveStyle({ borderBottomColor: '#2E2622' });
    expect(within(terms).getByText('Terms of Service')).toHaveStyle({ color: '#FFFCE3' });
    expect(within(sheet).getByRole('header', { name: 'Terms and privacy' })).toHaveStyle({ color: '#FFFCE3' });
  });
});

describe('ProfileScreen Appearance row', () => {
  const handlers = {
    onSignIn: jest.fn(),
    onJoin: jest.fn(),
    onOrders: jest.fn(),
    onAddresses: jest.fn(),
    onFeedback: jest.fn(),
    onAbout: jest.fn(),
    onHelp: jest.fn(),
    onDeleteAccount: jest.fn(),
    onSignedOut: jest.fn(),
    onRetrySession: jest.fn(),
  };
  const ui = <ProfileScreen {...handlers} />;
  const rowNames = () =>
    within(screen.getByLabelText('Account'))
      .getAllByRole('button')
      .map((row) => row.props.accessibilityLabel as string);
  const rootColour = (tree: HostTree) => styleOf(hostNodes(tree)[0] as HostNode).backgroundColor;
  const avatarColour = (tree: HostTree) => {
    const avatar = hostNodes(tree).find((node) => styleOf(node).width === 56 && styleOf(node).height === 56);
    return avatar && styleOf(avatar).backgroundColor;
  };

  beforeEach(() => {
    mockSummary = { firstName: 'Riya', email: 'riya.shah@example.com', addressCount: 2 };
  });

  it.each([
    ['a guest', { status: 'guest', uid: 'g1' } as const, 'Addresses'],
    ['a customer', { status: 'customer', uid: 'u1' } as const, 'Addresses, 2 saved'],
  ])('shows for %s, right after Addresses, on System by default', async (_who, state, addresses) => {
    mockState = state;
    await renderWithAppearance(ui, 'system');
    const names = rowNames();
    expect(names[names.indexOf(addresses) + 1]).toBe('Appearance, System');
    const row = screen.getByRole('button', { name: 'Appearance, System' });
    expect(row).toHaveProp('accessibilityHint', "Choose light, dark, or your phone's setting");
    expect(within(row).getByText('System')).toHaveStyle({ color: '#6B6B72' });
  });

  it('shows the saved choice', async () => {
    await renderWithAppearance(ui, 'light');
    expect(screen.getByRole('button', { name: 'Appearance, Light' })).toBeTruthy();
  });

  it('opens the sheet; choosing Dark closes it and draws Profile dark at once', async () => {
    mockState = { status: 'customer', uid: 'u1' };
    const result = await renderWithAppearance(ui, 'system');
    expect(rootColour(result.toJSON() as HostTree)).toBe('#FFFFFF');
    expect(screen.queryByTestId('appearance-sheet')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Appearance, System' }));
    const sheet = screen.getByTestId('appearance-sheet');
    expect(within(sheet).getByRole('radio', { name: 'System' })).toBeChecked();

    await fireEvent.press(within(sheet).getByRole('radio', { name: 'Dark' }));
    expect(result.store.write).toHaveBeenLastCalledWith('dark');
    expect(result.applyScheme).toHaveBeenLastCalledWith('dark');
    expect(screen.queryByTestId('appearance-sheet')).toBeNull();
    expect(screen.getByRole('button', { name: 'Appearance, Dark' })).toBeTruthy();

    const tree = result.toJSON() as HostTree;
    expect(rootColour(tree)).toBe('#0E0B09');
    expect(screen.getByLabelText('Account')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(avatarColour(tree)).toBe('#FAB62A');
    expect(within(screen.getByRole('button', { name: 'Appearance, Dark' })).getByText('Dark')).toHaveStyle({
      color: '#B5AA9C',
    });
    expect(findLightOnlyColours(tree)).toEqual([]);
  });

  it('choosing Light draws light even on a dark phone', async () => {
    mockSystemScheme('dark');
    mockState = { status: 'customer', uid: 'u1' };
    const result = await renderWithAppearance(ui, 'system');
    expect(rootColour(result.toJSON() as HostTree)).toBe('#0E0B09');

    await fireEvent.press(screen.getByRole('button', { name: 'Appearance, System' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Light' }));
    expect(result.store.write).toHaveBeenLastCalledWith('light');
    expect(result.applyScheme).toHaveBeenLastCalledWith('light');
    expect(screen.getByRole('button', { name: 'Appearance, Light' })).toBeTruthy();
    expect(rootColour(result.toJSON() as HostTree)).toBe('#FFFFFF');
    expect(screen.getByLabelText('Account')).toHaveStyle({ backgroundColor: '#FFFFFF' });
  });

  it('the sheet closes from its scrim and keeps the choice', async () => {
    const result = await renderWithAppearance(ui, 'dark');
    await fireEvent.press(screen.getByRole('button', { name: 'Appearance, Dark' }));
    await fireEvent.press(screen.getByTestId('appearance-sheet-scrim', { includeHiddenElements: true }));
    expect(screen.queryByTestId('appearance-sheet')).toBeNull();
    expect(result.store.write).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Appearance, Dark' })).toBeTruthy();
  });
});
