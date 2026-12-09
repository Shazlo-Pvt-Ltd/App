import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import type { AccountActions, SignInOutcome } from '../../../session/accountActions';
import type { SessionState } from '../../../session/domain/session';
import { ProfileScreen } from '../screens/ProfileScreen';
import { SignInScreen } from '../screens/SignInScreen';

let mockState: SessionState;
let mockActions: AccountActions;

jest.mock('../../../session/SessionProvider', () => ({
  useSessionState: () => mockState,
  useAccountActions: () => mockActions,
}));

beforeAll(() => {
  initI18n();
});

function actionsReturning(outcome: SignInOutcome): AccountActions {
  return {
    signInWithGoogle: jest.fn(async () => outcome),
    signInWithEmail: jest.fn(async () => outcome),
    signOut: jest.fn(async () => undefined),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState = { status: 'guest', uid: 'g1' };
  mockActions = actionsReturning({ outcome: 'signed_in' });
});

async function fillAndSubmit(email = 'riya@example.com', password = 'secret-1') {
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
}

describe('SignInScreen', () => {
  const onDone = jest.fn();
  const onCreateAccount = jest.fn();
  const open = () => render(<SignInScreen onDone={onDone} onCreateAccount={onCreateAccount} />);

  it('keeps Sign in disabled until the email and password are filled', async () => {
    await open();
    const button = () => screen.getByRole('button', { name: 'Sign in' });
    expect(button().props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
    expect(button().props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Password'), 'secret-1');
    expect(button().props.accessibilityState.disabled).toBe(false);
  });

  it('closes when the sign-in works', async () => {
    await open();
    await fillAndSubmit();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(mockActions.signInWithEmail).toHaveBeenCalledWith('riya@example.com', 'secret-1');
  });

  it('shows a wrong password under the password field and stays open', async () => {
    mockActions = actionsReturning({ outcome: 'failed', failure: 'wrong_credentials' });
    await open();
    await fillAndSubmit();
    const message = await screen.findByText("That email and password don't match.");
    // It belongs to the password field, as in the design, not to the form as a whole.
    expect(message).toBe(screen.getByTestId('error-Password'));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('says to join when Google has no Shazlo account yet', async () => {
    mockActions = actionsReturning({ outcome: 'no_account' });
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByText(/no Shazlo account for that Google account/)).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('does nothing visible when the Google picker is cancelled', async () => {
    mockActions = actionsReturning({ outcome: 'cancelled' });
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(mockActions.signInWithGoogle).toHaveBeenCalled());
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is off while the session is changing', async () => {
    mockState = { status: 'leaving', uid: 'g1', reason: 'account_switch' };
    await open();
    expect(screen.getByRole('button', { name: 'Continue with Google' }).props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('Email').props.editable).toBe(false);
  });

  it('goes to the join screen', async () => {
    await open();
    await fireEvent.press(screen.getByRole('link', { name: 'Create an account' }));
    expect(onCreateAccount).toHaveBeenCalledTimes(1);
  });
});

describe('ProfileScreen', () => {
  const onSignIn = jest.fn();

  it('offers a guest sign-in, not sign-out', async () => {
    await render(<ProfileScreen onSignIn={onSignIn} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('offers a customer sign-out, which runs the sign-out sequence', async () => {
    mockState = { status: 'customer', uid: 'u1' };
    await render(<ProfileScreen onSignIn={onSignIn} />);
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(mockActions.signOut).toHaveBeenCalledTimes(1));
  });

  it('cannot start a second sign-out while leaving', async () => {
    mockState = { status: 'leaving', uid: 'u1', reason: 'sign_out' };
    await render(<ProfileScreen onSignIn={onSignIn} />);
    expect(screen.getByRole('button', { name: 'Sign out' }).props.accessibilityState.disabled).toBe(true);
  });
});
