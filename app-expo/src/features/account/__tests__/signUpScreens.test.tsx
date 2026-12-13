import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import type { SessionState } from '../../../session/domain/session';
import type { GoogleOutcome, SignUpActions, SignUpOutcome } from '../../../session/signUpActions';
import { FinishSignUpScreen } from '../screens/FinishSignUpScreen';
import { SignUpScreen } from '../screens/SignUpScreen';
import { VerifyEmailScreen } from '../screens/VerifyEmailScreen';

let mockState: SessionState;
let mockSignUp: SignUpActions;

jest.mock('../../../session/SessionProvider', () => ({
  useSessionState: () => mockState,
  useSignUpActions: () => mockSignUp,
}));

beforeAll(() => {
  initI18n();
});

function signUpReturning(
  outcome: SignUpOutcome,
  pendingEmail: string | null = 'riya@example.com',
  google: GoogleOutcome = { outcome: 'cancelled' },
  pendingGoogleFirstName: string | null = 'Riya',
): SignUpActions {
  return {
    startEmailSignUp: jest.fn(async () => outcome),
    pendingEmail: jest.fn(() => pendingEmail),
    resendVerification: jest.fn(async () => outcome),
    checkEmailVerified: jest.fn(async () => outcome),
    changeEmail: jest.fn(async () => undefined),
    continueWithGoogle: jest.fn(async () => google),
    pendingGoogleFirstName: jest.fn(() => pendingGoogleFirstName),
    finishGoogleSignUp: jest.fn(async () => outcome),
    abandonGoogleSignUp: jest.fn(),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState = { status: 'guest', uid: 'g1' };
  mockSignUp = signUpReturning({ outcome: 'verification_sent' });
});

describe('SignUpScreen', () => {
  const onVerifyEmail = jest.fn();
  const onDone = jest.fn();
  const onSignIn = jest.fn();
  const onFinishSignUp = jest.fn();
  const onBack = jest.fn();
  const open = () =>
    render(
      <SignUpScreen
        onVerifyEmail={onVerifyEmail}
        onDone={onDone}
        onSignIn={onSignIn}
        onFinishSignUp={onFinishSignUp}
        onBack={onBack}
      />,
    );

  const createButton = () => screen.getByRole('button', { name: 'Create account' });
  const googleButton = () => screen.getByRole('button', { name: 'Continue with Google' });
  const agree = () =>
    fireEvent.press(screen.getByRole('checkbox', { name: 'I agree to the Terms and Privacy Policy' }));

  async function fillForm(password = 'shazlo-demo-1') {
    await fireEvent.changeText(screen.getByLabelText('First name'), 'Riya');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), password);
    await agree();
  }

  it('keeps Create account off until every field is valid and the terms are accepted', async () => {
    await open();
    expect(createButton().props.accessibilityState.disabled).toBe(true);

    await fireEvent.changeText(screen.getByLabelText('First name'), 'Riya');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'short');
    await agree();
    expect(createButton().props.accessibilityState.disabled).toBe(true); // 5 characters

    await fireEvent.changeText(screen.getByLabelText('Password'), 'long-enough');
    expect(createButton().props.accessibilityState.disabled).toBe(false);

    await agree(); // untick
    expect(createButton().props.accessibilityState.disabled).toBe(true);
  });

  it('sends the details and goes to the verify screen', async () => {
    await open();
    await fillForm();
    await fireEvent.press(createButton());
    await waitFor(() => expect(onVerifyEmail).toHaveBeenCalledTimes(1));
    expect(mockSignUp.startEmailSignUp).toHaveBeenCalledWith({
      firstName: 'Riya',
      email: 'riya@example.com',
      password: 'shazlo-demo-1',
      acceptedTerms: true,
    });
  });

  it('shows a taken email under the email field and stays on the form', async () => {
    mockSignUp = signUpReturning({ outcome: 'failed', failure: 'email_in_use' });
    await open();
    await fillForm();
    await fireEvent.press(createButton());
    const message = await screen.findByText('An account with this email already exists. Sign in instead.');
    expect(message).toBe(screen.getByTestId('error-Email'));
    expect(onVerifyEmail).not.toHaveBeenCalled();
  });

  it('shows a general failure under the form', async () => {
    mockSignUp = signUpReturning({ outcome: 'failed', failure: 'offline' });
    await open();
    await fillForm();
    await fireEvent.press(createButton());
    expect(await screen.findByText('No internet connection. Check it and try again.')).toBeTruthy();
    expect(screen.queryByTestId('error-Email')).toBeNull();
  });

  it('offers Continue with Google straight away; the details come after, and only for a new account', async () => {
    mockSignUp = signUpReturning({ outcome: 'verification_sent' }, null, {
      outcome: 'needs_details',
      firstName: 'Riya',
    });
    await open();
    expect(googleButton().props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(googleButton());
    await waitFor(() => expect(onFinishSignUp).toHaveBeenCalledTimes(1));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('closes when the Google account is already a Shazlo customer', async () => {
    mockSignUp = signUpReturning({ outcome: 'verification_sent' }, null, { outcome: 'signed_in' });
    await open();
    await fireEvent.press(googleButton());
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onFinishSignUp).not.toHaveBeenCalled();
  });

  it('does nothing when the Google picker is closed', async () => {
    await open();
    await fireEvent.press(googleButton());
    await waitFor(() => expect(mockSignUp.continueWithGoogle).toHaveBeenCalled());
    expect(onDone).not.toHaveBeenCalled();
    expect(onFinishSignUp).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is off while the session is changing', async () => {
    mockState = { status: 'leaving', uid: 'g1', reason: 'sign_out' };
    await open();
    expect(screen.getByLabelText('Email').props.editable).toBe(false);
  });

  it('is open again for someone who stepped back from the verify screen', async () => {
    mockState = { status: 'upgrading', uid: 'g1' };
    await open();
    expect(screen.getByLabelText('Email').props.editable).toBe(true);
  });

  it('the eye shows and hides the password', async () => {
    await open();
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(true);
    await fireEvent.press(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(true);
  });

  it('the back arrow goes back', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('opens the Terms and the Privacy Policy, and goes to sign-in', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await open();
    await fireEvent.press(screen.getByText('Terms'));
    await fireEvent.press(screen.getByText('Privacy Policy'));
    expect(openURL).toHaveBeenNthCalledWith(1, 'https://shazlo.store/terms');
    expect(openURL).toHaveBeenNthCalledWith(2, 'https://shazlo.store/privacy');

    await fireEvent.press(screen.getByText('Sign in'));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });
});

describe('VerifyEmailScreen', () => {
  const onDone = jest.fn();
  const onChangeEmail = jest.fn();
  const open = () => render(<VerifyEmailScreen onDone={onDone} onChangeEmail={onChangeEmail} />);

  it('shows which email the link went to', async () => {
    await open();
    expect(screen.getByText(/We sent a link to riya@example.com/)).toBeTruthy();
  });

  it('closes when the email is verified and sign-up completes', async () => {
    mockSignUp = signUpReturning({ outcome: 'completed' });
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'I have verified my email' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it('says it cannot see the email verified yet, and stays', async () => {
    mockSignUp = signUpReturning({ outcome: 'not_verified' });
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'I have verified my email' }));
    expect(await screen.findByText(/can't see your email as verified yet/)).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows what went wrong when completing fails', async () => {
    mockSignUp = signUpReturning({ outcome: 'failed', failure: 'account_exists' });
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'I have verified my email' }));
    expect(await screen.findByText('An account with these details already exists. Sign in instead.')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('sends the email again and says so', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Send the email again' }));
    expect(await screen.findByText('We sent the email again.')).toBeTruthy();
    expect(mockSignUp.resendVerification).toHaveBeenCalledTimes(1);
  });

  it('drops the email and goes back to the form for a different one', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Use a different email' }));
    await waitFor(() => expect(onChangeEmail).toHaveBeenCalledTimes(1));
    expect(mockSignUp.changeEmail).toHaveBeenCalledTimes(1);
  });

  it('offers to start again when the sign-up was interrupted, with no email to verify', async () => {
    mockSignUp = signUpReturning({ outcome: 'verification_sent' }, null);
    await open();
    expect(screen.getByText(/interrupted/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'I have verified my email' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Start again' }));
    expect(onChangeEmail).toHaveBeenCalledTimes(1);
  });
});

describe('FinishSignUpScreen', () => {
  const onDone = jest.fn();
  const onStartAgain = jest.fn();
  const onLeave = jest.fn();
  const open = () => render(<FinishSignUpScreen onDone={onDone} onStartAgain={onStartAgain} onBack={onLeave} />);
  const createButton = () => screen.getByRole('button', { name: 'Create account' });

  it('suggests the first name from Google and needs the terms before creating the account', async () => {
    mockSignUp = signUpReturning({ outcome: 'completed' });
    await open();
    expect(screen.getByLabelText('First name').props.value).toBe('Riya');
    expect(createButton().props.accessibilityState.disabled).toBe(true);

    await fireEvent.press(screen.getByRole('checkbox', { name: 'I agree to the Terms and Privacy Policy' }));
    await fireEvent.press(createButton());

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(mockSignUp.finishGoogleSignUp).toHaveBeenCalledWith({ firstName: 'Riya', acceptedTerms: true });
  });

  it('needs a first name', async () => {
    mockSignUp = signUpReturning({ outcome: 'completed' }, null, { outcome: 'cancelled' }, '');
    await open();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'I agree to the Terms and Privacy Policy' }));
    expect(createButton().props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('First name'), 'Pratik');
    expect(createButton().props.accessibilityState.disabled).toBe(false);
  });

  it('says what went wrong and stays', async () => {
    mockSignUp = signUpReturning({ outcome: 'failed', failure: 'account_exists' });
    await open();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'I agree to the Terms and Privacy Policy' }));
    await fireEvent.press(createButton());
    expect(await screen.findByText('An account with these details already exists. Sign in instead.')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('the back arrow leaves the step', async () => {
    mockSignUp = signUpReturning({ outcome: 'completed' });
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('offers to start again when nothing is waiting', async () => {
    mockSignUp = signUpReturning({ outcome: 'completed' }, null, { outcome: 'cancelled' }, null);
    await open();
    expect(screen.queryByLabelText('First name')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Start again' }));
    expect(onStartAgain).toHaveBeenCalledTimes(1);
  });

  it('drops the waiting sign-up when the person leaves the screen', async () => {
    const { unmount } = await open();
    expect(mockSignUp.abandonGoogleSignUp).not.toHaveBeenCalled();
    await unmount();
    expect(mockSignUp.abandonGoogleSignUp).toHaveBeenCalledTimes(1);
  });
});
