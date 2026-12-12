import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useAccountActions, useSessionState, useSignUpActions } from '../../../session/SessionProvider';
import type { SignInOutcome } from '../../../session/accountActions';
import type { SignInFailure } from '../../../session/signInFailure';
import { Button, MIN_TOUCH_TARGET_DP, Screen, spacing, Text, TextField } from '../../../ui';
import { SIGN_UP_FAILURE_KEYS } from '../signUpMessages';

export interface SignInScreenProps {
  /** Signed in as a customer: close the sign-in. */
  onDone: () => void;
  /** Go to the join (sign-up) screen. */
  onCreateAccount: () => void;
  /** Signed in with a Google account that has no Shazlo account yet: ask for its details. */
  onFinishSignUp: () => void;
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

export function SignInScreen({ onDone, onCreateAccount, onFinishSignUp }: SignInScreenProps) {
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
      <View style={styles.form}>
        <View style={styles.heading}>
          <Text variant="title" accessibilityRole="header">
            {t('signIn.title')}
          </Text>
          <Text variant="body" color="textSecondary">
            {t('signIn.subtitle')}
          </Text>
        </View>

        <Button
          label={t('signIn.google')}
          variant="secondary"
          disabled={unavailable}
          onPress={() => void continueWithGoogle()}
        />

        <Text variant="caption" color="textSecondary" style={styles.divider}>
          {t('signIn.orWithEmail')}
        </Text>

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

        <Button
          label={t('signIn.submit')}
          busy={busy}
          disabled={unavailable || email.trim() === '' || password === ''}
          onPress={() => void run(() => actions.signInWithEmail(email, password))}
        />

        <View style={styles.footer}>
          <Text variant="body" color="textSecondary">
            {t('signIn.newHere')}
          </Text>
          <Pressable accessibilityRole="link" onPress={onCreateAccount} style={styles.link}>
            <Text variant="label" color="brand">
              {t('signIn.createAccount')}
            </Text>
          </Pressable>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.lg },
  heading: { gap: spacing.xs },
  divider: { textAlign: 'center' },
  footer: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing.xs },
  link: { minHeight: MIN_TOUCH_TARGET_DP, justifyContent: 'center' },
});
