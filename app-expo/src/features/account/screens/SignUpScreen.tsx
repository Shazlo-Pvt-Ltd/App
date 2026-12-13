import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useSessionState, useSignUpActions } from '../../../session/SessionProvider';
import type { SignUpOutcome } from '../../../session/signUpActions';
import { Button, Checkbox, Screen, Text, TextField } from '../../../ui';
import { Divider, InlineLink, TitleHeader } from '../components/AuthParts';
import { PRIVACY_URL, SIGN_UP_FAILURE_KEYS, TERMS_URL } from '../signUpMessages';

export interface SignUpScreenProps {
  /** The verification email was sent: go to the verify-email screen. */
  onVerifyEmail: () => void;
  /** Signed up, or signed in to a Google account that already had a Shazlo account: close. */
  onDone: () => void;
  /** Signed in with a Google account that has no Shazlo account yet: ask for its details. */
  onFinishSignUp: () => void;
  onSignIn: () => void;
  /** The back arrow (to Sign in, as in the design). */
  onBack: () => void;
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

/**
 * The design screen "Create account" (SignUp in the canvas). Its gender and age fields are left out:
 * Core's completeSignUp does not take them.
 */
export function SignUpScreen({ onVerifyEmail, onDone, onSignIn, onFinishSignUp, onBack }: SignUpScreenProps) {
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
      <TitleHeader title={t('signUp.title')} backLabel={t('common.back')} onBack={onBack} />
      <View style={styles.form}>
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
        <TextField
          label={t('signUp.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          revealLabel={t('signUp.showPassword')}
          autoComplete="new-password"
          textContentType="newPassword"
          editable={!unavailable}
          error={text('password')}
          hint={t('signUp.passwordHint')}
        />

        <View style={styles.consent}>
          <Checkbox
            checked={acceptedTerms}
            onChange={setAcceptedTerms}
            accessibilityLabel={t('signUp.agreeLabel')}
            disabled={unavailable}
          />
          <Text variant="body" color="textSecondary" style={styles.consentText}>
            {t('signUp.agreePrefix')}
            <InlineLink label={t('signUp.terms')} onPress={() => openLink(TERMS_URL)} />
            {t('signUp.and')}
            <InlineLink label={t('signUp.privacy')} onPress={() => openLink(PRIVACY_URL)} />.
          </Text>
        </View>

        {message?.field === 'form' ? (
          <Text variant="caption" color="danger" accessibilityRole="alert">
            {t(message.key)}
          </Text>
        ) : null}

        <View style={styles.grow} />

        <Button
          label={t('signUp.submit')}
          busy={busy}
          disabled={unavailable || !complete}
          onPress={() => void run(() => signUp.startEmailSignUp({ firstName, email, password, acceptedTerms }))}
        />
        <Divider label={t('signUp.or')} variant="caption" />
        <Button
          label={t('signUp.google')}
          variant="secondary"
          disabled={unavailable}
          onPress={() => void continueWithGoogle()}
        />
        <Text variant="body" color="textSecondary" style={styles.centered}>
          {t('signUp.haveAccount')} <InlineLink label={t('signUp.signIn')} onPress={onSignIn} />
        </Text>
      </View>
    </Screen>
  );
}

// Spacing as in the screen: 8 between every item, 12 between the box and its sentence.
const styles = StyleSheet.create({
  form: { flexGrow: 1, gap: 8, paddingBottom: 12 },
  consent: { flexDirection: 'row', alignItems: 'flex-start', gap: 0, marginLeft: -13 },
  consentText: { flex: 1, lineHeight: 20, paddingTop: 13 },
  grow: { flexGrow: 1 },
  centered: { textAlign: 'center' },
});
