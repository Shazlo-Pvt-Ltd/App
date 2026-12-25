import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useAccountActions, useSessionState, useSignUpActions } from '../../../session/SessionProvider';
import type { PasswordResetOutcome, SignInOutcome } from '../../../session/accountActions';
import type { SignInFailure } from '../../../session/signInFailure';
import { Button, Divider, SessionErrorNotice, Text, TextField } from '../../../ui';
import { FormPage, LogoHeader, TextLink } from '../components/AuthParts';
import { useDoneOnceRecovered } from '../useDoneOnceRecovered';
import { SIGN_UP_FAILURE_KEYS } from '../signUpMessages';

export interface SignInScreenProps {
  /** Signed in as a customer: close the sign-in. */
  onDone: () => void;
  /** Go to the join (sign-up) screen. */
  onCreateAccount: () => void;
  /** Signed in with a Google account that has no Shazlo account yet: ask for its details. */
  onFinishSignUp: () => void;
  /** The back arrow: close the sign-in without signing in. */
  onBack: () => void;
  /** Try again after a start that failed. */
  onRetrySession: () => void;
}

const FAILURE_KEYS: Record<SignInFailure, string> = {
  wrong_credentials: 'signIn.errors.wrongCredentials',
  invalid_email: 'signIn.errors.invalidEmail',
  account_disabled: 'signIn.errors.accountDisabled',
  too_many_attempts: 'signIn.errors.tooManyAttempts',
  offline: 'signIn.errors.offline',
  account_deleted: 'signIn.errors.accountDeleted',
  unknown: 'signIn.errors.unknown',
};

/** What a password reset that did not go out says. A bad address is shown on the email field instead. */
const RESET_FAILURE_KEYS: Record<Exclude<PasswordResetOutcome, 'sent' | 'invalid_email'>, string> = {
  offline: 'signIn.errors.offline',
  too_many_attempts: 'signIn.errors.tooManyAttempts',
  failed: 'signIn.errors.resetFailed',
};

/** Something like name@host.tld, enough to ask for a reset. Firebase checks the address itself. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Where an error is shown: under the field it is about, or under the form. */
type Message = { field: 'email' | 'password' | 'form'; key: string };

/** The line under "Forgot password?" once a reset was asked for. The design has no screen for it. */
type ResetNote = { sentTo: string } | { failureKey: string };

function messageFor(outcome: SignInOutcome): Message | null {
  switch (outcome.outcome) {
    case 'no_account':
      return { field: 'form', key: 'signIn.errors.noAccount' };
    case 'failed': {
      const field =
        outcome.failure === 'wrong_credentials' ? 'password' : outcome.failure === 'invalid_email' ? 'email' : 'form';
      return { field, key: FAILURE_KEYS[outcome.failure] };
    }
    default:
      return null;
  }
}

/** The design screen S-06 "Sign in", with Forgot password. */
export function SignInScreen({ onDone, onCreateAccount, onFinishSignUp, onBack, onRetrySession }: SignInScreenProps) {
  const { t } = useTranslation();
  const actions = useAccountActions();
  const signUp = useSignUpActions();
  const session = useSessionState();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [resetNote, setResetNote] = useState<ResetNote | null>(null);

  // Only a guest can switch to an account; anything else is mid-change or has nobody to switch from.
  const unavailable = busy || resetting || session.status !== 'guest';
  useDoneOnceRecovered(session.status, onDone);

  async function run(attempt: () => Promise<SignInOutcome>) {
    setBusy(true);
    setMessage(null);
    setResetNote(null);
    const outcome = await attempt();
    setBusy(false);
    if (outcome.outcome === 'signed_in') onDone();
    else setMessage(messageFor(outcome));
  }

  /** The same "Continue with Google" as on sign-up: signs in, or asks for the details of a new account. */
  async function continueWithGoogle() {
    setBusy(true);
    setMessage(null);
    setResetNote(null);
    const outcome = await signUp.continueWithGoogle();
    setBusy(false);
    if (outcome.outcome === 'signed_in') onDone();
    else if (outcome.outcome === 'needs_details') onFinishSignUp();
    else if (outcome.outcome === 'failed') setMessage({ field: 'form', key: SIGN_UP_FAILURE_KEYS[outcome.failure] });
  }

  /** Forgot password: the reset link goes to the email typed above, so it has to be there first. */
  async function forgotPassword() {
    const address = email.trim();
    setMessage(null);
    setResetNote(null);
    if (!EMAIL_SHAPE.test(address)) {
      setMessage({ field: 'email', key: 'signIn.errors.emailFirst' });
      return;
    }
    setResetting(true);
    const outcome = await actions.sendPasswordReset(address);
    setResetting(false);
    if (outcome === 'sent') setResetNote({ sentTo: address });
    else if (outcome === 'invalid_email') setMessage({ field: 'email', key: 'signIn.errors.invalidEmail' });
    else setResetNote({ failureKey: RESET_FAILURE_KEYS[outcome] });
  }

  const text = (field: Message['field']) => (message?.field === field ? t(message.key) : undefined);
  const passwordError = text('password');

  return (
    <FormPage header={<LogoHeader backLabel={t('common.back')} onBack={onBack} />}>
      <View style={styles.page}>
        <Text variant="headline" accessibilityRole="header" style={styles.title}>
          {t('signIn.title')}
        </Text>
        <Text variant="body" color="textSecondary" style={styles.subtitle}>
          {t('signIn.subtitle')}
        </Text>

        {session.status === 'error' ? (
          <SessionErrorNotice offline={session.failure === 'offline'} onRetry={onRetrySession} style={styles.retry} />
        ) : null}

        <Button
          label={t('signIn.google')}
          variant="secondary"
          size="compact"
          disabled={unavailable}
          onPress={() => void continueWithGoogle()}
          style={styles.google}
        />

        <Divider label={t('signIn.orWithEmail')} labelWidth={90} style={styles.divider} />

        <TextField
          label={t('signIn.email')}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoComplete="email"
          textContentType="emailAddress"
          editable={!unavailable}
          error={text('email')}
        />
        <View style={styles.password}>
          <TextField
            label={t('signIn.password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            editable={!unavailable}
            error={passwordError}
          />
        </View>

        <TextLink
          label={t('signIn.forgotPassword')}
          accessibilityHint={t('signIn.forgotPasswordHint')}
          disabled={unavailable}
          onPress={() => void forgotPassword()}
          style={passwordError ? styles.forgotAfterError : styles.forgot}
        />
        {resetNote && 'sentTo' in resetNote ? (
          <Text variant="bodySmall" color="textSecondary" accessibilityLiveRegion="polite" style={styles.note}>
            {t('signIn.resetSent', { email: resetNote.sentTo })}
          </Text>
        ) : null}
        {resetNote && 'failureKey' in resetNote ? (
          <Text variant="bodySmall" color="danger" accessibilityRole="alert" style={styles.note}>
            {t(resetNote.failureKey)}
          </Text>
        ) : null}
        {message?.field === 'form' ? (
          <Text variant="bodySmall" color="danger" accessibilityRole="alert" style={styles.note}>
            {t(message.key)}
          </Text>
        ) : null}

        <View style={styles.grow} />

        <Button
          label={t('signIn.submit')}
          busy={busy}
          disabled={unavailable || email.trim() === '' || password === ''}
          onPress={() => void run(() => actions.signInWithEmail(email, password))}
          style={styles.submit}
        />
        <View style={styles.footer}>
          <Text variant="body" color="textSecondary">
            {t('signIn.newHere')}
          </Text>
          <TextLink label={t('signIn.createAccount')} onPress={onCreateAccount} style={styles.footerLink} />
        </View>
      </View>
    </FormPage>
  );
}

// Spacing as in S-06, from the header's bottom (64): the title at y 96 and the subtitle 6 under it,
// Continue with Google at 180, the divider's line at 260, the Email label at 292, 16 from a field to
// the next label, and Forgot password? 15 under the error line (at 484). Sign in sits 16 above the
// footer row, which is 22 high and 26 from the bottom (Sign in at 726 on an 844 screen).
const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: 16, paddingBottom: 26 },
  title: { marginTop: 32 },
  // 15/400 with a 1.2 line height.
  subtitle: { marginTop: 6, lineHeight: 18 },
  retry: { marginTop: 20 },
  google: { marginTop: 26 },
  // The 18-high label row is centred on the line, so it starts 23 under Google and ends 23 above Email.
  divider: { marginTop: 23, marginBottom: 23 },
  password: { marginTop: 16 },
  forgot: { marginTop: 16 },
  // The error row's text box is 19 high here against the design's 16.8, so 13 keeps the link at 484.
  forgotAfterError: { marginTop: 13 },
  note: { marginTop: 8 },
  grow: { flexGrow: 1 },
  submit: { marginTop: 24 },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    columnGap: 5,
    minHeight: 22,
    marginTop: 16,
  },
  footerLink: { alignSelf: 'center' },
});
