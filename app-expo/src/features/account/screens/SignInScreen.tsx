import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useAccountActions, useSessionState, useSignUpActions } from '../../../session/SessionProvider';
import type { SignInOutcome } from '../../../session/accountActions';
import type { SignInFailure } from '../../../session/signInFailure';
import { Button, Screen, Text, TextField } from '../../../ui';
import { Divider, InlineLink, LogoHeader } from '../components/AuthParts';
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
}

const FAILURE_KEYS: Record<SignInFailure, string> = {
  wrong_credentials: 'signIn.errors.wrongCredentials',
  invalid_email: 'signIn.errors.invalidEmail',
  account_disabled: 'signIn.errors.accountDisabled',
  too_many_attempts: 'signIn.errors.tooManyAttempts',
  offline: 'signIn.errors.offline',
  unknown: 'signIn.errors.unknown',
};

/** Where an error from signing in is shown: under the field it is about, or under the form. */
type Message = { field: 'email' | 'password' | 'form'; key: string };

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

/** The design screen "Sign in" (SignIn in the canvas). */
export function SignInScreen({ onDone, onCreateAccount, onFinishSignUp, onBack }: SignInScreenProps) {
  const { t } = useTranslation();
  const actions = useAccountActions();
  const signUp = useSignUpActions();
  const session = useSessionState();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  // Only a guest can switch to an account; anything else is mid-change or has nobody to switch from.
  const unavailable = busy || session.status !== 'guest';

  async function run(attempt: () => Promise<SignInOutcome>) {
    setBusy(true);
    setMessage(null);
    const outcome = await attempt();
    setBusy(false);
    if (outcome.outcome === 'signed_in') onDone();
    else setMessage(messageFor(outcome));
  }

  /** The same "Continue with Google" as on sign-up: signs in, or asks for the details of a new account. */
  async function continueWithGoogle() {
    setBusy(true);
    setMessage(null);
    const outcome = await signUp.continueWithGoogle();
    setBusy(false);
    if (outcome.outcome === 'signed_in') onDone();
    else if (outcome.outcome === 'needs_details') onFinishSignUp();
    else if (outcome.outcome === 'failed') setMessage({ field: 'form', key: SIGN_UP_FAILURE_KEYS[outcome.failure] });
  }

  const text = (field: Message['field']) => (message?.field === field ? t(message.key) : undefined);

  return (
    <Screen scroll>
      <View style={styles.page}>
        <LogoHeader backLabel={t('common.back')} onBack={onBack} />

        <View style={styles.heading}>
          <Text variant="display" accessibilityRole="header">
            {t('signIn.title')}
          </Text>
          <Text variant="body" color="textSecondary">
            {t('signIn.subtitle')}
          </Text>
        </View>

        <Button
          label={t('signIn.google')}
          variant="secondary"
          size="compact"
          disabled={unavailable}
          onPress={() => void continueWithGoogle()}
        />

        <Divider label={t('signIn.orWithEmail')} />

        <View style={styles.form}>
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
          <TextField
            label={t('signIn.password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            editable={!unavailable}
            error={text('password')}
          />
          {message?.field === 'form' ? (
            <Text variant="caption" color="danger" accessibilityRole="alert">
              {t(message.key)}
            </Text>
          ) : null}
        </View>

        <View style={styles.grow} />

        <View style={styles.bottom}>
          <Button
            label={t('signIn.submit')}
            busy={busy}
            disabled={unavailable || email.trim() === '' || password === ''}
            onPress={() => void run(() => actions.signInWithEmail(email, password))}
          />
          <Text variant="body" color="textSecondary" style={styles.centered}>
            {t('signIn.newHere')} <InlineLink label={t('signIn.createAccount')} onPress={onCreateAccount} />
          </Text>
        </View>
      </View>
    </Screen>
  );
}

// Spacing as in the screen: 24 between sections, 16 between fields, 14 above the footer line.
const styles = StyleSheet.create({
  page: { flexGrow: 1, gap: 24, paddingBottom: 16 },
  heading: { gap: 8 },
  form: { gap: 16 },
  grow: { flexGrow: 1 },
  bottom: { gap: 14 },
  centered: { textAlign: 'center' },
});
