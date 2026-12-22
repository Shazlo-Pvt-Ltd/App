import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import type {
  AccountActions,
  DeleteAccountFailure,
  DeleteAccountOutcome,
  DeletionMethod,
} from '../../../session/accountActions';
import type { SessionState } from '../../../session/domain/session';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { fontFamily } from '../../../ui';
import { DeleteAccountScreen } from '../screens/DeleteAccountScreen';

let mockActions: AccountActions;
let mockState: SessionState;

jest.mock('../../../session/SessionProvider', () => ({
  useAccountActions: () => mockActions,
  useSessionState: () => mockState,
}));

beforeAll(() => {
  initI18n();
});

/** An attempt the test settles itself, to look at the dialog while it is in flight. */
function deferred(): { promise: Promise<DeleteAccountOutcome>; settle: (outcome: DeleteAccountOutcome) => void } {
  let settle: (outcome: DeleteAccountOutcome) => void = () => undefined;
  const promise = new Promise<DeleteAccountOutcome>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

function actionsWith(method: DeletionMethod | null, ...outcomes: DeleteAccountOutcome[]): AccountActions {
  const deleteAccount = jest.fn<Promise<DeleteAccountOutcome>, Parameters<AccountActions['deleteAccount']>>();
  for (const outcome of outcomes) deleteAccount.mockResolvedValueOnce(outcome);
  return {
    signInWithEmail: jest.fn(),
    sendPasswordReset: jest.fn(),
    signOut: jest.fn(),
    deletionMethod: jest.fn(() => method),
    deletionBlock: jest.fn(async () => null),
    deleteAccount,
  };
}

const failed = (failure: DeleteAccountFailure): DeleteAccountOutcome => ({ outcome: 'failed', failure });

const GOOGLE: DeletionMethod = { kind: 'google' };
const PASSWORD: DeletionMethod = { kind: 'password', email: 'riya.shah@example.com' };

/** Only a customer is shown the dialog (the route checks). */
const CUSTOMER: SessionState = { status: 'customer', uid: 'u1' };

const onKeep = jest.fn();
const onDeleted = jest.fn();
const onOpenOrders = jest.fn();

type BackListener = Parameters<typeof BackHandler.addEventListener>[1];
let backListeners: BackListener[];

beforeEach(() => {
  jest.clearAllMocks();
  mockActions = actionsWith(GOOGLE);
  mockState = CUSTOMER;
  backListeners = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
    backListeners.push(listener);
    return { remove: () => backListeners.splice(backListeners.indexOf(listener), 1) };
  });
});

const open = () => render(<DeleteAccountScreen onKeep={onKeep} onDeleted={onDeleted} onOpenOrders={onOpenOrders} />);
const deleteButton = () => screen.getByRole('button', { name: 'Delete my account' });
const keepButton = () => screen.getByRole('button', { name: 'Keep my account' });
const scrim = () => screen.getByTestId('delete-account-scrim', { includeHiddenElements: true });
const failureLine = () => screen.queryByTestId('delete-account-failure');

/** Android's Back, as the newest listener gets it. Answers whether the screen handled it. */
async function pressBack(): Promise<boolean | null | undefined> {
  let handled: boolean | null | undefined;
  await act(async () => {
    handled = backListeners.at(-1)?.({ type: 'hardwareBackPress', timeStamp: Date.now() });
  });
  return handled;
}

/** Opens the password step and types a password. */
async function typePassword(password: string): Promise<void> {
  await fireEvent.press(deleteButton());
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
}

describe('DeleteAccountScreen', () => {
  describe('the confirm step (S-43)', () => {
    it('shows the title as a header, the body, the sign-in note and both buttons', async () => {
      await open();
      expect(screen.getByRole('header', { name: 'Delete your account?' })).toBeTruthy();
      expect(
        screen.getByText(
          'This removes your account, likes, closets and saved addresses. You will leave any shared closets. This cannot be undone.',
        ),
      ).toBeTruthy();
      expect(screen.getByText('To keep your account safe, we will ask you to sign in again first.')).toBeTruthy();
      expect(deleteButton()).toBeEnabled();
      expect(keepButton()).toBeEnabled();
      expect(failureLine()).toBeNull();
      // The dialog is named after its title for screen readers.
      expect(screen.getByTestId('delete-account').props.accessibilityLabel).toBe('Delete your account?');
    });

    it('is drawn in the type and colours of S-43', async () => {
      await open();
      expect(screen.getByRole('header', { name: 'Delete your account?' })).toHaveStyle({
        fontSize: 22,
        fontFamily: fontFamily.bold,
        lineHeight: 26.4,
        letterSpacing: 0,
        color: lightColors.textPrimary,
      });
      expect(screen.getByText(/^This removes your account/)).toHaveStyle({
        fontSize: 15,
        lineHeight: 21,
        color: lightColors.textSecondary,
        marginTop: 11,
      });
      expect(screen.getByText(/^To keep your account safe/)).toHaveStyle({
        fontSize: 13,
        lineHeight: 18.2,
        color: lightColors.textTertiary,
      });
      // The filled rust button, 54 high with 12 corners, then the outlined one, 52 high, 14 below.
      expect(deleteButton()).toHaveStyle({
        minHeight: 54,
        borderRadius: 12,
        backgroundColor: lightColors.dangerStrong,
        marginTop: 19,
      });
      expect(keepButton()).toHaveStyle({
        minHeight: 52,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: lightColors.borderButton,
        marginTop: 14,
      });
    });

    it('Keep my account and a tap on the scrim both keep the account', async () => {
      await open();
      await fireEvent.press(keepButton());
      await fireEvent.press(scrim());
      expect(onKeep).toHaveBeenCalledTimes(2);
      expect(mockActions.deleteAccount).not.toHaveBeenCalled();
    });

    it("Android's Back keeps the account too", async () => {
      await open();
      expect(await pressBack()).toBe(true);
      expect(onKeep).toHaveBeenCalledTimes(1);
    });
  });

  describe('a Google account', () => {
    it("Delete my account opens Google's picker through deleteAccount, then leaves once deleted", async () => {
      mockActions = actionsWith(GOOGLE, { outcome: 'deleted' });
      await open();
      await fireEvent.press(deleteButton());
      expect(mockActions.deleteAccount).toHaveBeenCalledWith({ kind: 'google' });
      expect(onDeleted).toHaveBeenCalledTimes(1);
      expect(onKeep).not.toHaveBeenCalled();
    });

    it('while the deletion is in flight, nothing closes the dialog', async () => {
      const attempt = deferred();
      mockActions = actionsWith(GOOGLE);
      jest.mocked(mockActions.deleteAccount).mockReturnValueOnce(attempt.promise);
      await open();
      await fireEvent.press(deleteButton());

      const busy = screen.getByRole('button', { name: 'Deleting your account' });
      expect(busy).toBeBusy();
      expect(busy).toBeDisabled();
      expect(keepButton()).toBeDisabled();
      await fireEvent.press(scrim());
      await fireEvent.press(keepButton());
      expect(await pressBack()).toBe(true);
      expect(onKeep).not.toHaveBeenCalled();

      await act(async () => attempt.settle({ outcome: 'deleted' }));
      expect(onDeleted).toHaveBeenCalledTimes(1);
      // Still busy while the route leaves for Welcome.
      expect(screen.getByRole('button', { name: 'Deleting your account' })).toBeDisabled();
    });

    it('a closed picker goes back to the confirm step without a message', async () => {
      mockActions = actionsWith(GOOGLE, { outcome: 'cancelled' });
      await open();
      await fireEvent.press(deleteButton());
      expect(screen.getByRole('header', { name: 'Delete your account?' })).toBeTruthy();
      expect(deleteButton()).toBeEnabled();
      expect(keepButton()).toBeEnabled();
      expect(failureLine()).toBeNull();
      expect(onDeleted).not.toHaveBeenCalled();
      await fireEvent.press(scrim());
      expect(onKeep).toHaveBeenCalledTimes(1);
    });

    it.each<[DeleteAccountFailure, string]>([
      ['offline', 'You are offline. Your account was not deleted.'],
      ['rate_limited', 'You have tried too many times today. Try again tomorrow.'],
      [
        'unavailable',
        'Shazlo could not check your sign-in just now. Your account was not deleted. Try again in a moment.',
      ],
      ['sign_in_stale', 'Please sign in again to delete your account.'],
      ['unconfirmed', 'We could not confirm the deletion. Check your connection, then try again.'],
      ['wrong_account', 'That is not the Google account you use for Shazlo. Try again and pick that one.'],
      ['too_many_attempts', 'Too many tries. Wait a few minutes, then try again.'],
    ])('%s says why above the buttons, and is never retried by itself', async (failure, line) => {
      mockActions = actionsWith(GOOGLE, failed(failure));
      await open();
      await fireEvent.press(deleteButton());
      const shown = screen.getByRole('alert');
      expect(shown).toHaveTextContent(line);
      expect(shown).toHaveStyle({ fontSize: 13, color: lightColors.danger });
      // Above the buttons, which stay as they were.
      expect(deleteButton()).toBeEnabled();
      expect(deleteButton()).toHaveStyle({ marginTop: 12 });
      expect(mockActions.deleteAccount).toHaveBeenCalledTimes(1);
      expect(onDeleted).not.toHaveBeenCalled();
    });

    it.each<DeleteAccountFailure>(['unknown', 'not_signed_in'])(
      '%s says to try again or write to the support address',
      async (failure) => {
        mockActions = actionsWith(GOOGLE, failed(failure));
        await open();
        await fireEvent.press(deleteButton());
        expect(screen.getByRole('alert')).toHaveTextContent(
          'Could not delete your account. Try again, or write to us at connect@shazlo.store.',
        );
      },
    );

    it('an attempt that throws instead of answering frees the dialog and says to try again', async () => {
      mockActions = actionsWith(GOOGLE);
      jest.mocked(mockActions.deleteAccount).mockRejectedValueOnce(new Error('boom'));
      await open();
      await fireEvent.press(deleteButton());
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Could not delete your account. Try again, or write to us at connect@shazlo.store.',
      );
      expect(deleteButton()).toBeEnabled();
      expect(keepButton()).toBeEnabled();
      expect(await pressBack()).toBe(true);
      expect(onKeep).toHaveBeenCalledTimes(1);
    });

    it('after sign_in_stale the next Delete opens the picker again, and the old line goes', async () => {
      mockActions = actionsWith(GOOGLE, failed('sign_in_stale'), { outcome: 'deleted' });
      await open();
      await fireEvent.press(deleteButton());
      expect(screen.getByRole('alert')).toBeTruthy();
      await fireEvent.press(deleteButton());
      expect(mockActions.deleteAccount).toHaveBeenNthCalledWith(2, { kind: 'google' });
      expect(failureLine()).toBeNull();
      expect(onDeleted).toHaveBeenCalledTimes(1);
    });
  });

  describe('an email account', () => {
    it('asks for the password in the same dialog, showing the email', async () => {
      mockActions = actionsWith(PASSWORD);
      await open();
      await fireEvent.press(deleteButton());
      expect(screen.getByRole('header', { name: 'Enter your password' })).toBeTruthy();
      expect(screen.getByText('To delete the account riya.shah@example.com, enter its password.')).toBeTruthy();
      const field = screen.getByLabelText('Password');
      expect(field.props.secureTextEntry).toBe(true);
      expect(field.props.autoComplete).toBe('current-password');
      expect(mockActions.deleteAccount).not.toHaveBeenCalled();
      expect(keepButton()).toBeEnabled();
    });

    it('Delete stays off until a password is typed, then sends it', async () => {
      mockActions = actionsWith(PASSWORD, { outcome: 'deleted' });
      await open();
      await fireEvent.press(deleteButton());
      expect(deleteButton()).toBeDisabled();
      await fireEvent.changeText(screen.getByLabelText('Password'), 'secret');
      expect(deleteButton()).toBeEnabled();
      await fireEvent.press(deleteButton());
      expect(mockActions.deleteAccount).toHaveBeenCalledWith({ kind: 'password', password: 'secret' });
      expect(onDeleted).toHaveBeenCalledTimes(1);
    });

    it('a wrong password shows on the field, which is cleared', async () => {
      mockActions = actionsWith(PASSWORD, failed('wrong_password'));
      await open();
      await typePassword('not-it');
      await fireEvent.press(deleteButton());
      expect(screen.getByTestId('error-Password')).toHaveTextContent('That password is not right.');
      expect(screen.getByLabelText('Password').props.value).toBe('');
      expect(deleteButton()).toBeDisabled();
      expect(failureLine()).toBeNull();
      // Typing again takes the error away.
      await fireEvent.changeText(screen.getByLabelText('Password'), 's');
      expect(screen.queryByTestId('error-Password')).toBeNull();
    });

    it('after sign_in_stale the password step stays, and the next Delete signs in again', async () => {
      mockActions = actionsWith(PASSWORD, failed('sign_in_stale'), { outcome: 'deleted' });
      await open();
      await typePassword('secret');
      await fireEvent.press(deleteButton());
      expect(screen.getByRole('alert')).toHaveTextContent('Please sign in again to delete your account.');
      expect(screen.getByRole('header', { name: 'Enter your password' })).toBeTruthy();
      await fireEvent.press(deleteButton());
      expect(mockActions.deleteAccount).toHaveBeenNthCalledWith(2, { kind: 'password', password: 'secret' });
      expect(onDeleted).toHaveBeenCalledTimes(1);
    });

    it('offline shows its line in the password step', async () => {
      mockActions = actionsWith(PASSWORD, failed('offline'));
      await open();
      await typePassword('secret');
      await fireEvent.press(deleteButton());
      expect(screen.getByRole('alert')).toHaveTextContent('You are offline. Your account was not deleted.');
      expect(screen.getByLabelText('Password').props.value).toBe('secret');
    });

    it('Keep my account leaves from the password step', async () => {
      mockActions = actionsWith(PASSWORD);
      await open();
      await typePassword('secret');
      await fireEvent.press(keepButton());
      expect(onKeep).toHaveBeenCalledTimes(1);
      expect(mockActions.deleteAccount).not.toHaveBeenCalled();
    });
  });

  describe('when Core refuses the identity under the dialog', () => {
    it('goes on as deleted after an attempt that could not be confirmed', async () => {
      mockActions = actionsWith(GOOGLE, failed('unconfirmed'));
      const { rerender } = await open();
      await fireEvent.press(deleteButton());
      expect(screen.getByRole('alert')).toHaveTextContent(/^We could not confirm the deletion\./);

      // The connection is back, a background request is refused `revoked`, and a fresh guest starts.
      mockState = { status: 'leaving', uid: 'u1', reason: 'revoked' };
      await rerender(<DeleteAccountScreen onKeep={onKeep} onDeleted={onDeleted} onOpenOrders={onOpenOrders} />);
      mockState = { status: 'guest', uid: 'g2' };
      await rerender(<DeleteAccountScreen onKeep={onKeep} onDeleted={onDeleted} onOpenOrders={onOpenOrders} />);

      expect(onDeleted).toHaveBeenCalledTimes(1);
      expect(onKeep).not.toHaveBeenCalled();
      // Nothing more can be pressed while the route leaves for Welcome.
      expect(keepButton()).toBeDisabled();
      expect(await pressBack()).toBe(true);
      expect(onKeep).not.toHaveBeenCalled();
      expect(mockActions.deleteAccount).toHaveBeenCalledTimes(1);
    });

    it('goes on as deleted once an attempt that found the session gone has answered', async () => {
      const attempt = deferred();
      jest.mocked(mockActions.deleteAccount).mockReturnValueOnce(attempt.promise);
      await open();
      await fireEvent.press(deleteButton());

      mockState = { status: 'guest', uid: 'g2' };
      await act(async () => attempt.settle(failed('not_signed_in')));

      expect(onDeleted).toHaveBeenCalledTimes(1);
    });

    it("waits for its own attempt: the deletion's leaving is not a refusal", async () => {
      const attempt = deferred();
      jest.mocked(mockActions.deleteAccount).mockReturnValueOnce(attempt.promise);
      const { rerender } = await open();
      await fireEvent.press(deleteButton());

      mockState = { status: 'leaving', uid: 'u1', reason: 'deletion' };
      await rerender(<DeleteAccountScreen onKeep={onKeep} onDeleted={onDeleted} onOpenOrders={onOpenOrders} />);
      expect(onDeleted).not.toHaveBeenCalled();

      // Core changed nothing: the same customer again.
      mockState = CUSTOMER;
      await act(async () => attempt.settle(failed('rate_limited')));
      expect(onDeleted).not.toHaveBeenCalled();
      expect(deleteButton()).toBeEnabled();
    });
  });

  describe('with an order on its way or a return waiting', () => {
    const title = () => screen.getByRole('header', { name: 'You have an open order' });

    it.each<[string, DeletionMethod]>([
      ['Google', GOOGLE],
      ['email', PASSWORD],
    ])('says why it must wait and leads to the orders, asking for no sign-in (%s)', async (_name, method) => {
      mockActions = actionsWith(method, failed('open_orders'));
      jest.mocked(mockActions.deletionBlock).mockResolvedValue('open_orders');
      await open();
      await fireEvent.press(deleteButton());

      expect(title()).toBeTruthy();
      expect(screen.getByText(/removes the name, phone and address the shop needs to deliver your order/)).toBeTruthy();
      expect(screen.getByText(/Write to us at connect@shazlo\.store\./)).toBeTruthy();
      expect(screen.queryByLabelText('Password')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull();
      expect(onDeleted).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByRole('button', { name: 'See your orders' }));
      expect(onOpenOrders).toHaveBeenCalledTimes(1);
      await fireEvent.press(keepButton());
      expect(onKeep).toHaveBeenCalledTimes(1);
    });

    it('says so too when the order was placed while the password was being typed', async () => {
      mockActions = actionsWith(PASSWORD, failed('open_orders'));
      await open();
      await typePassword('secret-1');
      await fireEvent.press(deleteButton());
      expect(title()).toBeTruthy();
      expect(screen.queryByLabelText('Password')).toBeNull();
    });

    it('stays on the first step, and says why, when the orders cannot be checked', async () => {
      mockActions = actionsWith(PASSWORD);
      jest.mocked(mockActions.deletionBlock).mockResolvedValueOnce('offline');
      await open();
      await fireEvent.press(deleteButton());
      expect(failureLine()).toHaveTextContent('You are offline. Your account was not deleted.');
      expect(screen.queryByLabelText('Password')).toBeNull();
      expect(deleteButton()).toBeEnabled();
    });
  });

  describe('an account the app cannot sign in again', () => {
    it('says to write to the support address, with no Delete button', async () => {
      mockActions = actionsWith(null);
      await open();
      await fireEvent.press(deleteButton());
      expect(
        screen.getByText(
          'This account cannot be deleted in the app. Write to us at connect@shazlo.store and we will delete it.',
        ),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull();
      expect(screen.queryByText(/we will ask you to sign in again/)).toBeNull();
      expect(mockActions.deleteAccount).not.toHaveBeenCalled();
      await fireEvent.press(keepButton());
      expect(onKeep).toHaveBeenCalledTimes(1);
    });
  });
});

describe('DeleteAccountScreen in dark (S-43)', () => {
  const ui = <DeleteAccountScreen onKeep={onKeep} onDeleted={onDeleted} onOpenOrders={onOpenOrders} />;

  /** Every host node under a node, parents first. */
  function hostNodes(node: HostNode): HostNode[] {
    const children = (node.children ?? []).filter((child): child is HostNode => typeof child !== 'string');
    return [node, ...children.flatMap(hostNodes)];
  }

  it('draws the scrim, dialog, warning circle, text and buttons in ink and paper', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(scrim()).toHaveStyle({ backgroundColor: 'rgba(0, 0, 0, 0.6)' });
    expect(screen.getByTestId('delete-account')).toHaveStyle({ backgroundColor: '#1A1512' });

    // The warning circle is the rust at 16%, with the rust warning glyph in it.
    const dialog = screen.getByTestId('delete-account') as unknown as HostNode;
    const circle = hostNodes(dialog).find((node) => styleOf(node).width === 56 && styleOf(node).height === 56);
    expect(circle && styleOf(circle).backgroundColor).toBe('rgba(232, 135, 90, 0.16)');
    const glyphs = hostNodes(circle as HostNode).filter((node) => styleOf(node).fontFamily === 'ionicons');
    expect(glyphs.map((glyph) => styleOf(glyph).color)).toEqual(['#E8875A']);

    expect(screen.getByRole('header', { name: 'Delete your account?' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText(/^This removes your account/)).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText(/^To keep your account safe/)).toHaveStyle({ color: '#B5AA9C' });
    const lock = hostNodes(dialog).filter(
      (node) => styleOf(node).fontFamily === 'ionicons' && styleOf(node).fontSize === 15,
    );
    expect(lock.map((glyph) => styleOf(glyph).color)).toEqual(['#B5AA9C']);

    expect(deleteButton()).toHaveStyle({ backgroundColor: '#E8875A' });
    expect(screen.getByText('Delete my account')).toHaveStyle({ color: '#17120E' });
    expect(keepButton()).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(screen.getByText('Keep my account')).toHaveStyle({ color: '#FFFCE3' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });

  it('a failure line is the dark danger text', async () => {
    mockActions = actionsWith(GOOGLE, failed('unconfirmed'));
    await renderInScheme(ui, 'dark');
    await fireEvent.press(deleteButton());
    expect(screen.getByRole('alert')).toHaveStyle({ color: '#FFB08A' });
  });

  it('changes every colour it draws', async () => {
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
