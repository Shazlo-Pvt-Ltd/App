import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { BackHandler, Linking } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import type { SessionState } from '../../../session/domain/session';
import type { GoogleOutcome, SignUpActions, SignUpOutcome } from '../../../session/signUpActions';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { fontFamily, typography } from '../../../ui';
import { PageHeader, TitleHeader } from '../components/AuthParts';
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
    mustAcceptTermsAgain: jest.fn(() => false),
    resendVerification: jest.fn(async () => outcome),
    checkEmailVerified: jest.fn(async () => outcome),
    changeEmail: jest.fn(async () => undefined),
    continueWithGoogle: jest.fn(async () => google),
    pendingGoogleFirstName: jest.fn(() => pendingGoogleFirstName),
    finishGoogleSignUp: jest.fn(async () => outcome),
    abandonEmailSignUp: jest.fn(),
    abandonGoogleSignUp: jest.fn(),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState = { status: 'guest', uid: 'g1' };
  mockSignUp = signUpReturning({ outcome: 'verification_sent' });
});

const AGREE = 'I agree to the Terms of use and Privacy policy';
const agree = () => fireEvent.press(screen.getByRole('checkbox', { name: AGREE }));
const agreeBox = () => screen.getByRole('checkbox', { name: AGREE });
const TERMS_CHANGED = 'Our Terms of use or Privacy policy changed. Read them, then tick the box to agree again.';
const genderChoice = (name: string) => screen.getByRole('radio', { name });
const isPicked = (name: string) => genderChoice(name).props.accessibilityState.checked;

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
        onRetrySession={jest.fn()}
      />,
    );

  const createButton = () => screen.getByRole('button', { name: 'Create account' });
  const googleButton = () => screen.getByRole('button', { name: 'Continue with Google' });

  async function fillForm(password = 'shazlo-demo-1') {
    await fireEvent.changeText(screen.getByLabelText('First name'), 'Riya');
    await fireEvent.changeText(screen.getByLabelText('Age'), '21');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), password);
    await agree();
  }

  it("shows the design's title and subtitle", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Create your account' })).toBeTruthy();
    expect(screen.getByText('Shop, save closets and order from Ahmedabad brands.')).toBeTruthy();
  });

  it('keeps Create account off until every field is valid and the terms are accepted', async () => {
    await open();
    expect(createButton().props.accessibilityState.disabled).toBe(true);

    await fireEvent.changeText(screen.getByLabelText('First name'), 'Riya');
    await fireEvent.changeText(screen.getByLabelText('Age'), '21');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'short');
    await agree();
    expect(createButton().props.accessibilityState.disabled).toBe(true); // 5 characters

    await fireEvent.changeText(screen.getByLabelText('Password'), 'long-enough');
    expect(createButton().props.accessibilityState.disabled).toBe(false);

    await agree(); // untick
    expect(createButton().props.accessibilityState.disabled).toBe(true);
  });

  it('needs an age, but not a gender', async () => {
    await open();
    await fillForm();
    expect(createButton().props.accessibilityState.disabled).toBe(false);
    await fireEvent.changeText(screen.getByLabelText('Age'), '');
    expect(createButton().props.accessibilityState.disabled).toBe(true);
  });

  it('takes digits only in the Age field, on the number pad', async () => {
    await open();
    const ageField = () => screen.getByLabelText('Age');
    expect(ageField().props.keyboardType).toBe('number-pad');
    expect(ageField().props.maxLength).toBe(3);
    await fireEvent.changeText(ageField(), '2-1.');
    expect(ageField().props.value).toBe('21');
  });

  it('picks one gender at a time, with none picked at first', async () => {
    await open();
    expect(['Female', 'Male', 'Other'].map(isPicked)).toEqual([false, false, false]);
    expect(screen.getByText('Sets which collection you see first. You can switch any time.')).toBeTruthy();

    await fireEvent.press(genderChoice('Male'));
    expect(['Female', 'Male', 'Other'].map(isPicked)).toEqual([false, true, false]);

    await fireEvent.press(genderChoice('Female'));
    expect(['Female', 'Male', 'Other'].map(isPicked)).toEqual([true, false, false]);
  });

  it('sends the details, with the age and gender, and goes to the verify screen', async () => {
    await open();
    await fillForm();
    await fireEvent.press(genderChoice('Female'));
    await fireEvent.press(createButton());
    await waitFor(() => expect(onVerifyEmail).toHaveBeenCalledTimes(1));
    expect(mockSignUp.startEmailSignUp).toHaveBeenCalledWith({
      firstName: 'Riya',
      age: 21,
      gender: 'WOMEN',
      email: 'riya@example.com',
      password: 'shazlo-demo-1',
      acceptedTerms: true,
    });
  });

  it.each([
    ['Male', 'MEN'],
    ['Other', 'OTHER'],
  ])('sends %s as %s', async (choice, sent) => {
    await open();
    await fillForm();
    await fireEvent.press(genderChoice(choice));
    await fireEvent.press(createButton());
    await waitFor(() => expect(mockSignUp.startEmailSignUp).toHaveBeenCalledTimes(1));
    expect(mockSignUp.startEmailSignUp).toHaveBeenCalledWith(expect.objectContaining({ gender: sent }));
  });

  it('sends no gender when none is picked', async () => {
    await open();
    await fillForm();
    await fireEvent.press(createButton());
    await waitFor(() => expect(mockSignUp.startEmailSignUp).toHaveBeenCalledTimes(1));
    expect(mockSignUp.startEmailSignUp).toHaveBeenCalledWith(expect.objectContaining({ age: 21, gender: null }));
  });

  it.each([
    ['too_young' as const, 'You need to be 13 or older to join Shazlo.'],
    ['invalid_age' as const, 'Enter your age in years.'],
  ])('shows %s under the Age field and stays on the form', async (failure, text) => {
    mockSignUp = signUpReturning({ outcome: 'failed', failure });
    await open();
    await fillForm();
    await fireEvent.press(createButton());
    const message = await screen.findByText(text);
    expect(message).toBe(screen.getByTestId('error-Age'));
    expect(onVerifyEmail).not.toHaveBeenCalled();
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

  it('opens the Terms of use and the Privacy policy, and goes to sign-in', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await open();
    await fireEvent.press(screen.getByText('Terms of use'));
    await fireEvent.press(screen.getByText('Privacy policy'));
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

  it('sets the email in bold, in the colour of the sentence around it', async () => {
    await open();
    expect(screen.getByText('riya@example.com')).toHaveStyle({
      fontFamily: fontFamily.bold,
      color: lightColors.textSecondary,
    });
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

  it('drops the waiting sign-up when the person leaves the screen, so Sign in opens again', async () => {
    const { unmount } = await open();
    expect(mockSignUp.abandonEmailSignUp).not.toHaveBeenCalled();
    await unmount();
    expect(mockSignUp.abandonEmailSignUp).toHaveBeenCalledTimes(1);
  });

  describe('when the terms changed after the person accepted them', () => {
    const verifiedButton = () => screen.getByRole('button', { name: 'I have verified my email' });

    /** Core refuses the accepted versions once; from then on the terms must be accepted again. */
    function termsChangeOnFirstCheck(after: SignUpOutcome = { outcome: 'completed' }) {
      let changed = false;
      mockSignUp = {
        ...signUpReturning({ outcome: 'completed' }),
        mustAcceptTermsAgain: jest.fn(() => changed),
        checkEmailVerified: jest.fn(async (input?: { acceptedTerms: boolean }) => {
          if (!changed) {
            changed = true;
            return { outcome: 'failed', failure: 'consent_outdated' } as const;
          }
          if (!input?.acceptedTerms) return { outcome: 'failed', failure: 'consent_outdated' } as const;
          if (after.outcome === 'failed' && after.failure === 'consent_outdated') return after;
          changed = false;
          return after;
        }),
      };
    }

    it('asks the person to accept them again, with the links, and waits for the box', async () => {
      termsChangeOnFirstCheck();
      const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
      await open();
      expect(screen.queryByRole('checkbox', { name: AGREE })).toBeNull();

      await fireEvent.press(verifiedButton());
      expect(await screen.findByText(TERMS_CHANGED)).toBeTruthy();
      expect(agreeBox().props.accessibilityState.checked).toBe(false);
      expect(verifiedButton().props.accessibilityState.disabled).toBe(true);
      expect(onDone).not.toHaveBeenCalled();

      await fireEvent.press(screen.getByText('Terms of use'));
      await fireEvent.press(screen.getByText('Privacy policy'));
      expect(openURL).toHaveBeenNthCalledWith(1, 'https://shazlo.store/terms');
      expect(openURL).toHaveBeenNthCalledWith(2, 'https://shazlo.store/privacy');

      await agree();
      expect(verifiedButton().props.accessibilityState.disabled).toBe(false);
      await fireEvent.press(verifiedButton());
      await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
      expect(mockSignUp.checkEmailVerified).toHaveBeenNthCalledWith(1, { acceptedTerms: false });
      expect(mockSignUp.checkEmailVerified).toHaveBeenLastCalledWith({ acceptedTerms: true });
    });

    it('unticks the box when Core says they changed again', async () => {
      termsChangeOnFirstCheck({ outcome: 'failed', failure: 'consent_outdated' });
      await open();
      await fireEvent.press(verifiedButton());
      await screen.findByText(TERMS_CHANGED);
      await agree();
      await fireEvent.press(verifiedButton());
      await waitFor(() => expect(mockSignUp.checkEmailVerified).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(agreeBox().props.accessibilityState.checked).toBe(false));
      expect(screen.getByText(TERMS_CHANGED)).toBeTruthy();
      expect(verifiedButton().props.accessibilityState.disabled).toBe(true);
      expect(onDone).not.toHaveBeenCalled();
    });

    it('keeps saying why the box is there after the email is sent again', async () => {
      mockSignUp = {
        ...signUpReturning({ outcome: 'verification_sent' }),
        mustAcceptTermsAgain: jest.fn(() => true),
      };
      await open();
      await fireEvent.press(screen.getByRole('button', { name: 'Send the email again' }));
      expect(await screen.findByText('We sent the email again.')).toBeTruthy();
      expect(screen.getByText(TERMS_CHANGED)).toBeTruthy();
      expect(screen.getAllByText(TERMS_CHANGED)).toHaveLength(1);
    });

    it('asks again when the screen opens after the terms changed', async () => {
      mockSignUp = { ...signUpReturning({ outcome: 'completed' }), mustAcceptTermsAgain: jest.fn(() => true) };
      await open();
      expect(screen.getByText(TERMS_CHANGED)).toBeTruthy();
      expect(agreeBox().props.accessibilityState.checked).toBe(false);
      expect(verifiedButton().props.accessibilityState.disabled).toBe(true);
    });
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

  it('suggests the first name from Google and needs the age and the terms before creating the account', async () => {
    mockSignUp = signUpReturning({ outcome: 'completed' });
    await open();
    expect(screen.getByLabelText('First name').props.value).toBe('Riya');
    expect(createButton().props.accessibilityState.disabled).toBe(true);

    await agree();
    expect(createButton().props.accessibilityState.disabled).toBe(true); // no age yet
    await fireEvent.changeText(screen.getByLabelText('Age'), '27');
    await fireEvent.press(genderChoice('Male'));
    await fireEvent.press(createButton());

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(mockSignUp.finishGoogleSignUp).toHaveBeenCalledWith({
      firstName: 'Riya',
      age: 27,
      gender: 'MEN',
      acceptedTerms: true,
    });
  });

  it('asks for the age and the gender as Create your account does', async () => {
    await open();
    expect(screen.getByLabelText('Age').props.keyboardType).toBe('number-pad');
    expect(['Female', 'Male', 'Other'].map(isPicked)).toEqual([false, false, false]);
    await fireEvent.press(genderChoice('Other'));
    expect(isPicked('Other')).toBe(true);
  });

  it('needs a first name', async () => {
    mockSignUp = signUpReturning({ outcome: 'completed' }, null, { outcome: 'cancelled' }, '');
    await open();
    await agree();
    await fireEvent.changeText(screen.getByLabelText('Age'), '27');
    expect(createButton().props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('First name'), 'Pratik');
    expect(createButton().props.accessibilityState.disabled).toBe(false);
  });

  it('shows an age Core will not take under the Age field', async () => {
    mockSignUp = signUpReturning({ outcome: 'failed', failure: 'too_young' });
    await open();
    await agree();
    await fireEvent.changeText(screen.getByLabelText('Age'), '12');
    await fireEvent.press(createButton());
    const message = await screen.findByText('You need to be 13 or older to join Shazlo.');
    expect(message).toBe(screen.getByTestId('error-Age'));
    expect(onDone).not.toHaveBeenCalled();
  });

  it('does not let Back leave while the account is being created', async () => {
    let settle: (outcome: SignUpOutcome) => void = () => undefined;
    mockSignUp = signUpReturning({ outcome: 'completed' });
    jest
      .mocked(mockSignUp.finishGoogleSignUp)
      .mockReturnValueOnce(new Promise<SignUpOutcome>((resolve) => (settle = resolve)));
    const listeners: (() => boolean | null | undefined)[] = [];
    const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
      const heard = () => listener({ type: 'hardwareBackPress', timeStamp: Date.now() });
      listeners.push(heard);
      return { remove: () => listeners.splice(listeners.indexOf(heard), 1) };
    });
    await open();
    await agree();
    await fireEvent.changeText(screen.getByLabelText('Age'), '27');
    expect(listeners).toHaveLength(0);
    await fireEvent.press(createButton());

    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toBeDisabled();
    await fireEvent.press(back);
    expect(onLeave).not.toHaveBeenCalled();
    // Android's Back is taken, and goes nowhere.
    expect(listeners.at(-1)?.()).toBe(true);

    await act(async () => settle({ outcome: 'failed', failure: 'offline' }));
    expect(listeners).toHaveLength(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('says what went wrong and stays', async () => {
    mockSignUp = signUpReturning({ outcome: 'failed', failure: 'account_exists' });
    await open();
    await agree();
    await fireEvent.changeText(screen.getByLabelText('Age'), '27');
    await fireEvent.press(createButton());
    expect(await screen.findByText('An account with these details already exists. Sign in instead.')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('unticks the terms when Core says they changed, so the person must accept them again', async () => {
    mockSignUp = signUpReturning({ outcome: 'failed', failure: 'consent_outdated' });
    await open();
    await agree();
    await fireEvent.changeText(screen.getByLabelText('Age'), '27');
    await fireEvent.press(createButton());
    expect(await screen.findByText(TERMS_CHANGED)).toBeTruthy();
    expect(agreeBox().props.accessibilityState.checked).toBe(false);
    expect(createButton().props.accessibilityState.disabled).toBe(true);
    expect(mockSignUp.finishGoogleSignUp).toHaveBeenCalledTimes(1);

    await agree();
    await fireEvent.press(createButton());
    await waitFor(() => expect(mockSignUp.finishGoogleSignUp).toHaveBeenCalledTimes(2));
    expect(mockSignUp.finishGoogleSignUp).toHaveBeenLastCalledWith(expect.objectContaining({ acceptedTerms: true }));
  });

  it('keeps the terms ticked for any other failure', async () => {
    mockSignUp = signUpReturning({ outcome: 'failed', failure: 'offline' });
    await open();
    await agree();
    await fireEvent.changeText(screen.getByLabelText('Age'), '27');
    await fireEvent.press(createButton());
    expect(await screen.findByText('No internet connection. Check it and try again.')).toBeTruthy();
    expect(agreeBox().props.accessibilityState.checked).toBe(true);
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

describe('the pushed-page headers', () => {
  const onBack = jest.fn();

  it("Create your account's title is 24/700 at x 56", async () => {
    await render(<TitleHeader title="Create your account" backLabel="Back" onBack={onBack} />);
    const title = screen.getByRole('header', { name: 'Create your account' });
    expect(title).toHaveStyle({ ...typography.title, marginLeft: 56, marginTop: 22 });
  });

  it('About and Help keep their 22/700 title at x 52', async () => {
    await render(<PageHeader title="About us" backLabel="Back" onBack={onBack} />);
    const title = screen.getByRole('header', { name: 'About us' });
    expect(title).toHaveStyle({ ...typography.pageTitle, marginLeft: 52, marginTop: 22 });
  });

  it('puts the back arrow in a 40 box at (8, 18)', async () => {
    await render(<PageHeader title="About us" backLabel="Back" onBack={onBack} />);
    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toHaveStyle({ position: 'absolute', left: 8, top: 18, width: 40, height: 40 });
    await fireEvent.press(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

/** Every host node under a node (or a tree), parents first. */
function hostNodes(tree: HostTree | HostNode): HostNode[] {
  const roots = tree === null ? [] : Array.isArray(tree) ? tree : [tree];
  return roots.flatMap((node) => [
    node,
    ...hostNodes((node.children ?? []).filter((child): child is HostNode => typeof child !== 'string')),
  ]);
}

/** The colours of the Ionicons glyphs under a node (Icon draws them too). */
const glyphColours = (node: HostTree | HostNode) =>
  hostNodes(node)
    .filter((child) => styleOf(child).fontFamily === 'ionicons')
    .map((glyph) => styleOf(glyph).color);

const asNode = (element: unknown) => element as HostNode;

describe('SignUpScreen in dark (S-07)', () => {
  const ui = (
    <SignUpScreen
      onVerifyEmail={jest.fn()}
      onDone={jest.fn()}
      onSignIn={jest.fn()}
      onFinishSignUp={jest.fn()}
      onBack={jest.fn()}
      onRetrySession={jest.fn()}
    />
  );

  it('draws the page, text, fields, gender, box and Create account in ink and paper', async () => {
    const result = await renderInScheme(ui, 'dark');
    const tree = result.toJSON() as HostTree;
    expect(styleOf(hostNodes(tree)[0] as HostNode).backgroundColor).toBe('#0E0B09');
    expect(screen.getByRole('header', { name: 'Create your account' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Shop, save closets and order from Ahmedabad brands.')).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('First name')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Gender')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('or')).toHaveStyle({ color: '#B5AA9C' });
    for (const label of ['First name', 'Age', 'Email', 'Password']) {
      expect(screen.getByLabelText(label)).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    }
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });
    expect(findLightOnlyColours(tree)).toEqual([]);

    // The picked gender is amber with an ink label; the others stay card with a control border.
    await fireEvent.press(genderChoice('Female'));
    expect(genderChoice('Female')).toHaveStyle({ backgroundColor: '#FAB62A', borderColor: '#FAB62A' });
    expect(within(genderChoice('Female')).getByText('Female')).toHaveStyle({ color: '#17120E' });
    expect(genderChoice('Male')).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(within(genderChoice('Male')).getByText('Male')).toHaveStyle({ color: '#FFFCE3' });

    // The ticked box is amber with an ink tick.
    await fireEvent.changeText(screen.getByLabelText('First name'), 'Riya');
    await fireEvent.changeText(screen.getByLabelText('Age'), '21');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'shazlo-demo-1');
    await agree();
    const box = hostNodes(asNode(agreeBox())).find((node) => styleOf(node).width === 22);
    expect(box && styleOf(box).backgroundColor).toBe('#FAB62A');
    expect(glyphColours(asNode(agreeBox()))).toEqual(['#17120E']);

    const create = screen.getByRole('button', { name: 'Create account' });
    expect(create).toBeEnabled();
    expect(create).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(within(create).getByText('Create account')).toHaveStyle({ color: '#17120E' });
  });

  it('draws a field error with the rust border and icon, and the dark danger text', async () => {
    mockSignUp = signUpReturning({ outcome: 'failed', failure: 'email_in_use' });
    await renderInScheme(ui, 'dark');
    await fireEvent.changeText(screen.getByLabelText('First name'), 'Riya');
    await fireEvent.changeText(screen.getByLabelText('Age'), '21');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'shazlo-demo-1');
    await agree();
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    const message = await screen.findByTestId('error-Email');
    expect(message).toHaveStyle({ color: '#FFB08A' });
    expect(glyphColours(asNode(message.parent))).toEqual(['#E8875A']);
    expect(screen.getByLabelText('Email')).toHaveStyle({ borderColor: '#E8875A' });
  });

  it('changes every colour it draws', async () => {
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});

describe('VerifyEmailScreen in dark (S-08)', () => {
  const ui = <VerifyEmailScreen onDone={jest.fn()} onChangeEmail={jest.fn()} />;

  it('draws the mail circle, text and buttons in ink and paper', async () => {
    const result = await renderInScheme(ui, 'dark');
    const tree = result.toJSON() as HostTree;
    expect(styleOf(hostNodes(tree)[0] as HostNode).backgroundColor).toBe('#0E0B09');
    const circle = hostNodes(tree).find((node) => styleOf(node).width === 96 && styleOf(node).height === 96);
    expect(circle && styleOf(circle).backgroundColor).toBe('#241D19');
    expect(glyphColours(circle as HostNode)).toEqual(['#FFFCE3']);
    expect(screen.getByRole('header', { name: 'Check your inbox!' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText(/We sent a link to/)).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('riya@example.com')).toHaveStyle({ color: '#D9CFC2' });
    const hint = screen.getByText('Not there? Check spam or promotions.');
    expect(hint).toHaveStyle({ color: '#B5AA9C' });
    expect(glyphColours(asNode(hint.parent))).toEqual(['#B5AA9C']);

    const verified = screen.getByRole('button', { name: 'I have verified my email' });
    expect(verified).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(within(verified).getByText('I have verified my email')).toHaveStyle({ color: '#17120E' });
    const resend = screen.getByRole('button', { name: 'Send the email again' });
    expect(resend).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(within(resend).getByText('Send the email again')).toHaveStyle({ color: '#FFFCE3' });
    expect(glyphColours(asNode(resend))).toEqual(['#FFFCE3']);
    expect(screen.getByText('Use a different email')).toHaveStyle({ color: '#FFFCE3' });
    expect(findLightOnlyColours(tree)).toEqual([]);
  });

  it('says the email was sent again in the dark success green (decision D1)', async () => {
    await renderInScheme(ui, 'dark');
    await fireEvent.press(screen.getByRole('button', { name: 'Send the email again' }));
    expect(await screen.findByText('We sent the email again.')).toHaveStyle({ color: '#81C784' });
  });

  it('says a refusal in the dark danger text', async () => {
    mockSignUp = signUpReturning({ outcome: 'not_verified' });
    await renderInScheme(ui, 'dark');
    await fireEvent.press(screen.getByRole('button', { name: 'I have verified my email' }));
    expect(await screen.findByRole('alert')).toHaveStyle({ color: '#FFB08A' });
  });

  it('changes every colour it draws, with an email and after an interrupted sign-up', async () => {
    expect(await findUnchangedColours(ui)).toEqual([]);
    mockSignUp = signUpReturning({ outcome: 'verification_sent' }, null);
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});

describe('FinishSignUpScreen in dark', () => {
  const ui = <FinishSignUpScreen onDone={jest.fn()} onStartAgain={jest.fn()} onBack={jest.fn()} />;

  it('draws the page, fields and gender in ink and paper', async () => {
    const result = await renderInScheme(ui, 'dark');
    const tree = result.toJSON() as HostTree;
    expect(styleOf(hostNodes(tree)[0] as HostNode).backgroundColor).toBe('#0E0B09');
    expect(screen.getByLabelText('First name')).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(genderChoice('Other')).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(findLightOnlyColours(tree)).toEqual([]);
  });

  it('changes every colour it draws, with a Google name and after an interrupted sign-up', async () => {
    expect(await findUnchangedColours(ui)).toEqual([]);
    mockSignUp = signUpReturning({ outcome: 'completed' }, 'riya@example.com', { outcome: 'cancelled' }, null);
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
