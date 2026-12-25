import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { processColor, StyleSheet } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import type { AccountActions, PasswordResetOutcome, SignInOutcome } from '../../../session/accountActions';
import type { SessionState } from '../../../session/domain/session';
import type { GoogleOutcome, SignUpActions } from '../../../session/signUpActions';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightWashes,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { SignInScreen } from '../screens/SignInScreen';
import { WelcomeScreen } from '../screens/WelcomeScreen';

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

function actionsReturning(outcome: SignInOutcome, reset: PasswordResetOutcome = 'sent'): AccountActions {
  return {
    signInWithEmail: jest.fn(async () => outcome),
    sendPasswordReset: jest.fn(async () => reset),
    signOut: jest.fn(async () => undefined),
    deletionMethod: jest.fn(() => null),
    deletionBlock: jest.fn(async () => null),
    deleteAccount: jest.fn(),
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
    mustAcceptTermsAgain: jest.fn(() => false),
    resendVerification: unused,
    checkEmailVerified: unused,
    changeEmail: unused,
    pendingGoogleFirstName: jest.fn(() => null),
    finishGoogleSignUp: unused,
    abandonEmailSignUp: jest.fn(),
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
  const onBack = jest.fn();
  const open = () =>
    render(
      <SignInScreen
        onDone={onDone}
        onCreateAccount={onCreateAccount}
        onFinishSignUp={onFinishSignUp}
        onBack={onBack}
        onRetrySession={jest.fn()}
      />,
    );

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

  it("shows a wrong password under the password field, in the design's words, and stays open", async () => {
    mockActions = actionsReturning({ outcome: 'failed', failure: 'wrong_credentials' });
    await open();
    await fillAndSubmit();
    const message = await screen.findByText("That password doesn't match this email.");
    // It belongs to the password field, as in the design, not to the form as a whole.
    expect(message).toBe(screen.getByTestId('error-Password'));
    expect(screen.queryByTestId('error-Email')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('says when the account signed in to was just deleted, on the form, and stays open', async () => {
    mockActions = actionsReturning({ outcome: 'failed', failure: 'account_deleted' });
    await open();
    await fillAndSubmit();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This account was just deleted. You can sign up again in about 10 minutes.',
    );
    expect(screen.queryByTestId('error-Password')).toBeNull();
    expect(screen.queryByTestId('error-Email')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
  });

  describe('Forgot password', () => {
    const forgot = () => fireEvent.press(screen.getByRole('link', { name: 'Forgot password?' }));

    it('is a link under the password field that says what it does', async () => {
      await open();
      const link = screen.getByRole('link', { name: 'Forgot password?' });
      expect(link.props.accessibilityHint).toBe('Emails you a link to set a new password');
      expect(screen.getByText('Forgot password?')).toHaveStyle({ fontSize: 15, textDecorationLine: 'underline' });
    });

    it('asks for the email first when it is empty, and sends nothing', async () => {
      await open();
      await forgot();
      expect(screen.getByTestId('error-Email')).toHaveTextContent('Enter your email first, then tap Forgot password.');
      expect(mockActions.sendPasswordReset).not.toHaveBeenCalled();
      expect(screen.queryByText(/We sent a reset link/)).toBeNull();
    });

    it('asks for the email first when what is typed is not an email, and sends nothing', async () => {
      await open();
      await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@');
      await forgot();
      expect(screen.getByTestId('error-Email')).toHaveTextContent('Enter your email first, then tap Forgot password.');
      expect(mockActions.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('sends the reset link to the typed email and says so under the link', async () => {
      await open();
      await fireEvent.changeText(screen.getByLabelText('Email'), '  riya@example.com ');
      await forgot();
      expect(await screen.findByText('We sent a reset link to riya@example.com.')).toBeTruthy();
      expect(mockActions.sendPasswordReset).toHaveBeenCalledTimes(1);
      expect(mockActions.sendPasswordReset).toHaveBeenCalledWith('riya@example.com');
      // It needs no password, and it neither signs in nor closes the screen.
      expect(mockActions.signInWithEmail).not.toHaveBeenCalled();
      expect(onDone).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it.each([
      ['offline', 'No internet connection. Check it and try again.'],
      ['too_many_attempts', 'Too many attempts. Try again in a few minutes.'],
      ['failed', 'We could not send a reset link. Try again.'],
    ] as const)('says when the link could not go out (%s)', async (outcome, words) => {
      mockActions = actionsReturning({ outcome: 'signed_in' }, outcome);
      await open();
      await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
      await forgot();
      expect(await screen.findByRole('alert')).toHaveTextContent(words);
      expect(screen.queryByText(/We sent a reset link/)).toBeNull();
    });

    it('shows an address Firebase refuses on the email field', async () => {
      mockActions = actionsReturning({ outcome: 'signed_in' }, 'invalid_email');
      await open();
      await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
      await forgot();
      await waitFor(() => expect(screen.getByTestId('error-Email')).toHaveTextContent('Enter a valid email address.'));
    });

    it('clears a sign-in error when a reset is asked for, and the reset note when signing in again', async () => {
      mockActions = actionsReturning({ outcome: 'failed', failure: 'wrong_credentials' });
      await open();
      await fillAndSubmit();
      expect(await screen.findByTestId('error-Password')).toBeTruthy();

      await forgot();
      expect(await screen.findByText('We sent a reset link to riya@example.com.')).toBeTruthy();
      expect(screen.queryByTestId('error-Password')).toBeNull();

      await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
      expect(await screen.findByTestId('error-Password')).toBeTruthy();
      expect(screen.queryByText(/We sent a reset link/)).toBeNull();
    });

    it('cannot be asked for while the session is changing', async () => {
      mockState = { status: 'leaving', uid: 'g1', reason: 'account_switch' };
      await open();
      await forgot();
      expect(mockActions.sendPasswordReset).not.toHaveBeenCalled();
    });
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

  it('the back arrow closes Sign in', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('shows the Shazlo logo, as in the design', async () => {
    await open();
    expect(screen.getByLabelText('Shazlo')).toBeTruthy();
  });

  it('goes to the join screen', async () => {
    await open();
    // A link after "New to Shazlo?", as in the design.
    expect(screen.getByText('New to Shazlo?')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: 'Create an account' }));
    expect(onCreateAccount).toHaveBeenCalledTimes(1);
  });

  describe('as drawn in S-06', () => {
    it('places the back box at (8, 24), 40 square, and the 100x29 logo 32 from the top', async () => {
      await open();
      const back = screen.getByRole('button', { name: 'Back' });
      expect(back).toHaveStyle({ position: 'absolute', left: 8, top: 24, width: 40, height: 40 });
      expect(back.props.hitSlop).toBe(4);
      expect(screen.getByLabelText('Shazlo')).toHaveStyle({
        width: 100,
        height: 29,
        marginTop: 32,
        alignSelf: 'center',
      });
    });

    it('titles the screen 28/700 with the subtitle 6 under it', async () => {
      await open();
      const title = screen.getByRole('header', { name: 'Sign in to Shazlo' });
      expect(title).toHaveStyle({ fontSize: 28, lineHeight: 34, letterSpacing: -0.4, marginTop: 32 });
      expect(screen.getByText('Keep your likes, bag and orders on every phone.')).toHaveStyle({
        fontSize: 15,
        lineHeight: 18,
        marginTop: 6,
      });
    });

    it('draws Continue with Google 48 high with a 15/600 label, and Sign in 54 high', async () => {
      await open();
      expect(screen.getByRole('button', { name: 'Continue with Google' })).toHaveStyle({ minHeight: 48 });
      expect(screen.getByText('Continue with Google')).toHaveStyle({ fontSize: 15 });
      expect(screen.getByRole('button', { name: 'Sign in' })).toHaveStyle({ minHeight: 54 });
    });

    it('keeps the footer 26 from the bottom of the page', async () => {
      await open();
      // The title sits straight in the page, whose bottom padding is the 26 under the footer row.
      const page = screen.getByRole('header', { name: 'Sign in to Shazlo' }).parent;
      expect(StyleSheet.flatten(page?.props.style)).toMatchObject({ paddingHorizontal: 16, paddingBottom: 26 });
    });
  });
});

describe('WelcomeScreen, the way in to Sign in (S-01)', () => {
  const onStart = jest.fn();
  const onSignIn = jest.fn();
  const open = () => render(<WelcomeScreen onStart={onStart} onSignIn={onSignIn} />);

  it('keeps the logo as the header and both ways on', async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Shazlo' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping' }));
    await fireEvent.press(screen.getByRole('button', { name: 'I have an account' }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it("centres the 262x103 logo at the design's 356.5 of 844", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Shazlo' })).toHaveStyle({
      position: 'absolute',
      top: `${(356.5 / 844) * 100}%`,
      left: '50%',
      width: 262,
      height: 103,
      marginTop: -51.5,
      marginLeft: -131,
    });
  });

  it('draws two 54 buttons, 14 apart, 24 in from the sides and 24 above the bottom inset', async () => {
    await open();
    const start = screen.getByRole('button', { name: 'Start swiping' });
    expect(start).toHaveStyle({ minHeight: 54, borderRadius: 14 });
    expect(screen.getByRole('button', { name: 'I have an account' })).toHaveStyle({ minHeight: 54, borderRadius: 14 });
    expect(start.parent).toHaveStyle({ gap: 14, paddingHorizontal: 24, paddingBottom: 24 });
  });

  it('shades the wall with the welcome wash', async () => {
    await open();
    // The native gradient gets its colours already processed, so compare them the same way.
    const [gradient] = screen.container.queryAll((node) => node.type === 'ViewManagerAdapter_ExpoLinearGradient');
    expect(gradient?.props.colors).toEqual(lightWashes.welcome.colors.map((colour) => processColor(colour)));
    expect(gradient?.props.locations).toEqual(lightWashes.welcome.locations);
  });
});

/** The first host node of a render: the screen's root. */
const rootOf = (tree: HostTree) => (Array.isArray(tree) ? tree[0] : tree) as HostNode;

/** The Ionicons glyphs among a node's children (Icon draws them too). */
const glyphsBeside = (node: { parent: unknown }) =>
  ((node.parent as HostNode).children ?? []).filter(
    (child): child is HostNode => typeof child !== 'string' && styleOf(child).fontFamily === 'ionicons',
  );

describe('SignInScreen in dark (S-06)', () => {
  const ui = (
    <SignInScreen
      onDone={jest.fn()}
      onCreateAccount={jest.fn()}
      onFinishSignUp={jest.fn()}
      onBack={jest.fn()}
      onRetrySession={jest.fn()}
    />
  );

  it('draws the page, text, fields, Google and Sign in in ink and paper', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(styleOf(rootOf(result.toJSON() as HostTree)).backgroundColor).toBe('#0E0B09');
    expect(screen.getByRole('header', { name: 'Sign in to Shazlo' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Keep your likes, bag and orders on every phone.')).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('or with email')).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('Email')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Password')).toHaveStyle({ color: '#FFFCE3' });
    for (const field of [screen.getByLabelText('Email'), screen.getByLabelText('Password')]) {
      expect(field).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37', color: '#FFFCE3' });
      expect(field.props.cursorColor).toBe('#FFFCE3');
    }
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);

    await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'secret-1');
    const submit = screen.getByRole('button', { name: 'Sign in' });
    expect(submit).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(within(submit).getByText('Sign in')).toHaveStyle({ color: '#17120E' });
  });

  it('draws an error with the rust border and icon, and the dark danger text', async () => {
    mockActions = actionsReturning({ outcome: 'failed', failure: 'wrong_credentials' });
    await renderInScheme(ui, 'dark');
    await fillAndSubmit();
    const message = await screen.findByTestId('error-Password');
    expect(message).toHaveStyle({ color: '#FFB08A' });
    expect(glyphsBeside(message).map((glyph) => styleOf(glyph).color)).toEqual(['#E8875A']);
    expect(screen.getByLabelText('Password')).toHaveStyle({ borderColor: '#E8875A' });
  });

  it('changes every colour it draws', async () => {
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});

describe('WelcomeScreen in dark (S-01)', () => {
  const ui = <WelcomeScreen onStart={jest.fn()} onSignIn={jest.fn()} />;

  it('stays exactly as it is in light', async () => {
    const light = await renderInScheme(ui, 'light');
    const lightTree = light.toJSON() as HostTree;
    await light.unmount();
    const dark = await renderInScheme(ui, 'dark');
    const darkTree = dark.toJSON() as HostTree;

    expect(styleOf(rootOf(darkTree)).backgroundColor).toBe('#000000');
    const [gradient] = screen.container.queryAll((node) => node.type === 'ViewManagerAdapter_ExpoLinearGradient');
    expect(gradient?.props.colors).toEqual(lightWashes.welcome.colors.map((colour) => processColor(colour)));
    expect(gradient?.props.locations).toEqual(lightWashes.welcome.locations);

    const start = screen.getByRole('button', { name: 'Start swiping' });
    expect(start).toHaveStyle({ backgroundColor: '#F6C752' });
    expect(within(start).getByText('Start swiping')).toHaveStyle({ color: '#111111' });
    const haveAccount = screen.getByRole('button', { name: 'I have an account' });
    expect(haveAccount).toHaveStyle({ borderColor: 'rgba(255, 255, 255, 0.6)' });
    expect(within(haveAccount).getByText('I have an account')).toHaveStyle({ color: '#FFFFFF' });

    // Every node, colour and photo is the same in both themes (handlers left out: each render has its own).
    expect(JSON.stringify(darkTree)).toBe(JSON.stringify(lightTree));
    expect(findLightOnlyColours(darkTree)).toEqual([]);
  });
});
