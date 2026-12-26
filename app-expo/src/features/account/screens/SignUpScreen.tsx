import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useSessionState, useSignUpActions } from '../../../session/SessionProvider';
import type { SignUpGender, SignUpOutcome } from '../../../session/signUpActions';
import { Button, Divider, SessionErrorNotice, Text, TextField } from '../../../ui';
import { AgeField, ConsentRow, FormPage, GenderChoice, InlineLink, TitleHeader } from '../components/AuthParts';
import { useDoneOnceRecovered } from '../useDoneOnceRecovered';
import { SIGN_UP_FAILURE_KEYS } from '../signUpMessages';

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
  /** Try again after a start that failed. */
  onRetrySession: () => void;
}

const MIN_PASSWORD_LENGTH = 8;

/** Where an error is shown: under the field it is about, or under the form. */
type Message = { field: 'age' | 'email' | 'password' | 'form'; key: string };

function messageFor(outcome: SignUpOutcome): Message | null {
  if (outcome.outcome !== 'failed') return null;
  const key = SIGN_UP_FAILURE_KEYS[outcome.failure];
  switch (outcome.failure) {
    case 'too_young':
    case 'invalid_age':
      return { field: 'age', key };
    case 'email_in_use':
    case 'invalid_email':
      return { field: 'email', key };
    case 'weak_password':
      return { field: 'password', key };
    default:
      return { field: 'form', key };
  }
}

/**
 * The design screen S-07 "Create your account". The age is required (Core needs a year of birth and
 * refuses anyone under 13); the gender is not, and nothing is picked at first. Both are held with the
 * first name until the email is verified.
 */
export function SignUpScreen({
  onVerifyEmail,
  onDone,
  onSignIn,
  onFinishSignUp,
  onBack,
  onRetrySession,
}: SignUpScreenProps) {
  const { t } = useTranslation();
  const signUp = useSignUpActions();
  const session = useSessionState();
  const [firstName, setFirstName] = useState('');
  const [gender, setGender] = useState<SignUpGender | null>(null);
  const [age, setAge] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  // A guest signs up; someone who stepped back from the verify screen is `upgrading` until its check answers.
  const unavailable = busy || (session.status !== 'guest' && session.status !== 'upgrading');
  useDoneOnceRecovered(session.status, onDone);
  const complete =
    firstName.trim() !== '' &&
    age !== '' &&
    email.trim() !== '' &&
    password.length >= MIN_PASSWORD_LENGTH &&
    acceptedTerms;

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

  const createAccount = () =>
    void run(() => signUp.startEmailSignUp({ firstName, age: Number(age), gender, email, password, acceptedTerms }));

  const text = (field: Message['field']) => (message?.field === field ? t(message.key) : undefined);

  return (
    <FormPage header={<TitleHeader title={t('signUp.title')} backLabel={t('common.back')} onBack={onBack} />}>
      <View style={styles.page}>
        <Text variant="body" color="textSecondary" style={styles.subtitle}>
          {t('signUp.subtitle')}
        </Text>
        {session.status === 'error' ? (
          <SessionErrorNotice offline={session.failure === 'offline'} onRetry={onRetrySession} style={styles.retry} />
        ) : null}
        <View style={styles.fields}>
          <TextField
            label={t('signUp.firstName')}
            value={firstName}
            onChangeText={setFirstName}
            autoCapitalize="words"
            autoComplete="given-name"
            textContentType="givenName"
            editable={!unavailable}
          />
          <View style={styles.genderAndAge}>
            <GenderChoice value={gender} onChange={setGender} disabled={unavailable} />
            <AgeField value={age} onChange={setAge} editable={!unavailable} error={text('age')} />
          </View>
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
        </View>

        <View style={styles.consent}>
          <ConsentRow checked={acceptedTerms} onChange={setAcceptedTerms} disabled={unavailable} />
        </View>

        {message?.field === 'form' ? (
          <Text variant="bodySmall" color="danger" accessibilityRole="alert" style={styles.formError}>
            {t(message.key)}
          </Text>
        ) : null}

        <View style={styles.grow} />

        <Button
          label={t('signUp.submit')}
          busy={busy}
          disabled={unavailable || !complete}
          onPress={createAccount}
          style={styles.create}
        />
        <Divider label={t('signUp.or')} labelWidth={30} style={styles.divider} />
        <Button
          label={t('signUp.google')}
          variant="secondary"
          size="small"
          disabled={unavailable}
          onPress={() => void continueWithGoogle()}
        />
        <Text variant="bodySmall" color="textSecondary" style={styles.footer}>
          {t('signUp.haveAccount')} <InlineLink label={t('signUp.signIn')} onPress={onSignIn} />
        </Text>
      </View>
    </FormPage>
  );
}

// Spacing as in S-07, from the header's bottom (58): the subtitle 12 below, 12 to the first label,
// 16 from a field to the next label (8 after the gender helper), the box 12 under the password hint,
// Create account 28 under the box, 13 around the divider and 18 above the footer.
const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingTop: 12, paddingHorizontal: 16, paddingBottom: 12 },
  // 15/400 with a 1.35 line height, at most 330 wide.
  subtitle: { lineHeight: 20.25, maxWidth: 330, marginBottom: 12 },
  retry: { marginBottom: 16 },
  fields: { gap: 16 },
  genderAndAge: { gap: 8 },
  // The checkbox's touch target reaches 13 above and below its box.
  consent: { marginTop: 12 - 13 },
  formError: { marginTop: 8 },
  grow: { flexGrow: 1 },
  create: { marginTop: 28 - 13 },
  divider: { marginVertical: 13 },
  footer: { marginTop: 19, textAlign: 'center' },
});
