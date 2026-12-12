import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useSessionState, useSignUpActions } from '../../../session/SessionProvider';
import type { SignUpOutcome } from '../../../session/signUpActions';
import { Button, Checkbox, MIN_TOUCH_TARGET_DP, Screen, spacing, Text, TextField } from '../../../ui';
import { PRIVACY_URL, SIGN_UP_FAILURE_KEYS, TERMS_URL } from '../signUpMessages';

export interface SignUpScreenProps {
  /** The verification email was sent: go to the verify-email screen. */
  onVerifyEmail: () => void;
  /** Signed up, or signed in to a Google account that already had a Shazlo account: close. */
  onDone: () => void;
  /** Signed in with a Google account that has no Shazlo account yet: ask for its details. */
  onFinishSignUp: () => void;
  onSignIn: () => void;
}

const MIN_PASSWORD_LENGTH = 8;

/** Where an error is shown: under the field it is about, or under the form. */
type Message = { field: 'email' | 'password' | 'form'; key: string };

function messageFor(outcome: SignUpOutcome): Message | null {
  if (outcome.outcome !== 'failed') return null;
  const key = SIGN_UP_FAILURE_KEYS[outcome.failure];
  switch (outcome.failure) {
    case 'email_in_use':
    case 'invalid_email':
      return { field: 'email', key };
    case 'weak_password':
      return { field: 'password', key };
    default:
      return { field: 'form', key };
  }
}

function openLink(url: string) {
  void Linking.openURL(url).catch(() => undefined);
}

export function SignUpScreen({ onVerifyEmail, onDone, onSignIn, onFinishSignUp }: SignUpScreenProps) {
  const { t } = useTranslation();
  const signUp = useSignUpActions();
  const session = useSessionState();
  const [firstName, setFirstName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  // A guest signs up; someone who stepped back from the verify screen is still `upgrading`.
  const unavailable = busy || (session.status !== 'guest' && session.status !== 'upgrading');
  const complete =
    firstName.trim() !== '' && email.trim() !== '' && password.length >= MIN_PASSWORD_LENGTH && acceptedTerms;

  async function run(attempt: () => Promise<SignUpOutcome>) {
    setBusy(true);
    setMessage(null);
    const outcome = await attempt();
    setBusy(false);
    switch (outcome.outcome) {
      case 'verification_sent':
        return onVerifyEmail();
      case 'completed':
        return onDone();
      default:
        setMessage(messageFor(outcome));
    }
  }

  /** The same "Continue with Google" as on Sign in: signs in, or asks for the details of a new account. */
  async function continueWithGoogle() {
    setBusy(true);
    setMessage(null);
    const outcome = await signUp.continueWithGoogle();
    setBusy(false);
    if (outcome.outcome === 'signed_in') onDone();
    else if (outcome.outcome === 'needs_details') onFinishSignUp();
    else if (outcome.outcome === 'failed') setMessage(messageFor(outcome));
  }

  const text = (field: Message['field']) => (message?.field === field ? t(message.key) : undefined);

  return (
    <Screen scroll>
      <View style={styles.form}>
        <Text variant="title" accessibilityRole="header">
          {t('signUp.title')}
        </Text>

        <TextField
          label={t('signUp.firstName')}
          value={firstName}
          onChangeText={setFirstName}
          autoCapitalize="words"
          autoComplete="given-name"
          textContentType="givenName"
          editable={!unavailable}
        />
        <TextField
          label={t('signUp.email')}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoComplete="email"
          textContentType="emailAddress"
          editable={!unavailable}
          error={text('email')}
        />
        <View style={styles.passwordBlock}>
          <TextField
            label={t('signUp.password')}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            editable={!unavailable}
            error={text('password')}
          />
          <Text variant="caption" color="textSecondary">
            {t('signUp.passwordHint')}
          </Text>
        </View>

        <View style={styles.consent}>
          <Checkbox
            checked={acceptedTerms}
            onChange={setAcceptedTerms}
            accessibilityLabel={t('signUp.agreeLabel')}
            disabled={unavailable}
          />
          <Text variant="body" color="textSecondary" style={styles.consentText}>
            {t('signUp.agreePrefix')}
            <Text variant="body" color="brand" accessibilityRole="link" onPress={() => openLink(TERMS_URL)}>
              {t('signUp.terms')}
            </Text>
            {t('signUp.and')}
            <Text variant="body" color="brand" accessibilityRole="link" onPress={() => openLink(PRIVACY_URL)}>
              {t('signUp.privacy')}
            </Text>
            .
          </Text>
        </View>

        {message?.field === 'form' ? (
          <Text variant="caption" color="danger" accessibilityRole="alert">
            {t(message.key)}
          </Text>
        ) : null}

        <Button
          label={t('signUp.submit')}
          busy={busy}
          disabled={unavailable || !complete}
          onPress={() => void run(() => signUp.startEmailSignUp({ firstName, email, password, acceptedTerms }))}
        />

        <Text variant="caption" color="textSecondary" style={styles.centered}>
          {t('signUp.or')}
        </Text>

        <Button
          label={t('signUp.google')}
          variant="secondary"
          // The first name and the terms are asked for after the account is chosen, only if it is new.
          disabled={unavailable}
          onPress={() => void continueWithGoogle()}
        />

        <View style={styles.footer}>
          <Text variant="body" color="textSecondary">
            {t('signUp.haveAccount')}
          </Text>
          <Pressable accessibilityRole="link" onPress={onSignIn} style={styles.link}>
            <Text variant="label" color="brand">
              {t('signUp.signIn')}
            </Text>
          </Pressable>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.lg },
  passwordBlock: { gap: spacing.xs },
  consent: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  consentText: { flex: 1 },
  centered: { textAlign: 'center' },
  footer: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing.xs },
  link: { minHeight: MIN_TOUCH_TARGET_DP, justifyContent: 'center' },
});
