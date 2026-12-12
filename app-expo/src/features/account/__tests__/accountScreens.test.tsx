import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import type { AccountActions, SignInOutcome } from '../../../session/accountActions';
import type { SessionState } from '../../../session/domain/session';
import type { GoogleOutcome, SignUpActions } from '../../../session/signUpActions';
import { ProfileScreen } from '../screens/ProfileScreen';
import { SignInScreen } from '../screens/SignInScreen';

let mockState: SessionState;
let mockActions: AccountActions;
let mockSignUp: SignUpActions;

jest.mock('../../../session/SessionProvider', () => ({
  useSessionState: () => mockState,
  useAccountActions: () => mockActions,
  useSignUpActions: () => mockSignUp,
}));

beforeAll(() => {
  initI18n();
});

function actionsReturning(outcome: SignInOutcome): AccountActions {
  return {
    signInWithEmail: jest.fn(async () => outcome),
    signOut: jest.fn(async () => undefined),
  };
}

/** Only "Continue with Google" is used by these screens; the rest must not be called. */
function googleReturning(outcome: GoogleOutcome): SignUpActions {
  const unused = jest.fn(async () => {
    throw new Error('not used by this screen');
  });
  return {
    continueWithGoogle: jest.fn(async () => outcome),
    startEmailSignUp: unused,
    pendingEmail: jest.fn(() => null),
    resendVerification: unused,
    checkEmailVerified: unused,
    changeEmail: unused,
    pendingGoogleFirstName: jest.fn(() => null),
    finishGoogleSignUp: unused,
    abandonGoogleSignUp: jest.fn(),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState = { status: 'guest', uid: 'g1' };
  mockActions = actionsReturning({ outcome: 'signed_in' });
  mockSignUp = googleReturning({ outcome: 'signed_in' });
});

async function fillAndSubmit(email = 'riya@example.com', password = 'secret-1') {
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
}

describe('SignInScreen', () => {
  const onDone = jest.fn();
  const onCreateAccount = jest.fn();
  const onFinishSignUp = jest.fn();
  const open = () =>
    render(<SignInScreen onDone={onDone} onCreateAccount={onCreateAccount} onFinishSignUp={onFinishSignUp} />);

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

  describe('Continue with Google', () => {
    const pressGoogle = () => fireEvent.press(screen.getByRole('button', { name: 'Continue with Google' }));

    it('closes when the Google account is already a Shazlo customer', async () => {
      await open();
      await pressGoogle();
      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
      expect(onFinishSignUp).not.toHaveBeenCalled();
    });

    it('goes on to the details step for a Google account that is new to Shazlo, instead of a dead end', async () => {
      mockSignUp = googleReturning({ outcome: 'needs_details', firstName: 'Riya' });
      await open();
      await pressGoogle();
      await waitFor(() => expect(onFinishSignUp).toHaveBeenCalledTimes(1));
      expect(onDone).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('does nothing visible when the picker is closed', async () => {
      mockSignUp = googleReturning({ outcome: 'cancelled' });
      await open();
      await pressGoogle();
      await waitFor(() => expect(mockSignUp.continueWithGoogle).toHaveBeenCalled());
      expect(onDone).not.toHaveBeenCalled();
      expect(onFinishSignUp).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says what went wrong when it fails', async () => {
      mockSignUp = googleReturning({ outcome: 'failed', failure: 'offline' });
      await open();
      await pressGoogle();
      expect(await screen.findByText('No internet connection. Check it and try again.')).toBeTruthy();
      expect(onDone).not.toHaveBeenCalled();
    });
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
