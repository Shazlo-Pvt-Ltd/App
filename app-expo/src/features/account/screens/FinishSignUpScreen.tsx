import { useEffect, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useSignUpActions } from '../../../session/SessionProvider';
import type { SignUpGender, SignUpOutcome } from '../../../session/signUpActions';
import { Button, Text, TextField } from '../../../ui';
import { AgeField, ConsentRow, FormPage, GenderChoice, TitleHeader } from '../components/AuthParts';
import { SIGN_UP_FAILURE_KEYS } from '../signUpMessages';

export interface FinishSignUpScreenProps {
  /** The account is created: close the sign-in flow. */
  onDone: () => void;
  /** Nothing is waiting (the app restarted, or a link opened this screen): back to Sign in. */
  onStartAgain: () => void;
  /** The back arrow: leave without creating the account. */
  onBack: () => void;
}

/** Where an error is shown: under the Age field, or under the form. */
type Message = { field: 'age' | 'form'; key: string };

function messageFor(outcome: SignUpOutcome): Message | null {
  if (outcome.outcome !== 'failed') return null;
  const key = SIGN_UP_FAILURE_KEYS[outcome.failure];
  return outcome.failure === 'too_young' || outcome.failure === 'invalid_age'
    ? { field: 'age', key }
    : { field: 'form', key };
}

/**
 * The last step of "Continue with Google" for an account that is new to Shazlo: the person is signed
 * in with Google already, and adds the first name and the age (and a gender, if they like) and accepts
 * the terms. Core needs the age as it does for an email sign-up. There is no design screen for it; it
 * is made of S-07's parts, with the same rules and copy, so it looks the same.
 *
 * While the account is being created neither the back arrow nor Android's Back leaves: Core may
 * make the customer all the same, and leaving would drop its answer and show a guest.
 */
export function FinishSignUpScreen({ onDone, onStartAgain, onBack }: FinishSignUpScreenProps) {
  const { t } = useTranslation();
  const signUp = useSignUpActions();
  const suggested = signUp.pendingGoogleFirstName();
  const [firstName, setFirstName] = useState(suggested ?? '');
  const [gender, setGender] = useState<SignUpGender | null>(null);
  const [age, setAge] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  // Leaving the screen without finishing (Back) drops the waiting sign-up. After finishing, this does nothing.
  useEffect(() => () => signUp.abandonGoogleSignUp(), [signUp]);

  useEffect(() => {
    if (!busy) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [busy]);

  async function finish() {
    setBusy(true);
    setMessage(null);
    const outcome = await signUp.finishGoogleSignUp({ firstName, age: Number(age), gender, acceptedTerms });
    setBusy(false);
    if (outcome.outcome === 'completed') return onDone();
    // Core has newer terms than the ones accepted: untick the box, so only the person can accept them.
    if (outcome.outcome === 'failed' && outcome.failure === 'consent_outdated') setAcceptedTerms(false);
    setMessage(messageFor(outcome));
  }

  const header = (
    <TitleHeader title={t('finishSignUp.title')} backLabel={t('common.back')} onBack={onBack} backDisabled={busy} />
  );

  if (suggested === null) {
    return (
      <FormPage header={header}>
        <View style={styles.page}>
          <Text variant="body" color="textSecondary" style={styles.lead}>
            {t('finishSignUp.interrupted')}
          </Text>
          <View style={styles.grow} />
          <Button label={t('finishSignUp.startAgain')} onPress={onStartAgain} />
        </View>
      </FormPage>
    );
  }

  return (
    <FormPage header={header}>
      <View style={styles.page}>
        <Text variant="body" color="textSecondary" style={styles.lead}>
          {t('finishSignUp.body')}
        </Text>
        <View style={styles.fields}>
          <TextField
            label={t('signUp.firstName')}
            value={firstName}
            onChangeText={setFirstName}
            autoCapitalize="words"
            autoComplete="given-name"
            textContentType="givenName"
            editable={!busy}
          />
          <View style={styles.genderAndAge}>
            <GenderChoice value={gender} onChange={setGender} disabled={busy} />
            <AgeField
              value={age}
              onChange={setAge}
              editable={!busy}
              error={message?.field === 'age' ? t(message.key) : undefined}
            />
          </View>
        </View>
        <View style={styles.consent}>
          <ConsentRow checked={acceptedTerms} onChange={setAcceptedTerms} disabled={busy} />
        </View>
        {message?.field === 'form' ? (
          <Text variant="bodySmall" color="danger" accessibilityRole="alert" style={styles.formError}>
            {t(message.key)}
          </Text>
        ) : null}
        <View style={styles.grow} />
        <Button
          label={t('finishSignUp.submit')}
          busy={busy}
          disabled={busy || firstName.trim() === '' || age === '' || !acceptedTerms}
          onPress={() => void finish()}
          style={styles.create}
        />
      </View>
    </FormPage>
  );
}

// S-07's spacing: the text 12 under the header, 16 between fields (8 after the gender helper), the box
// 16 under the last field and the button 28 under the box.
const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingTop: 12, paddingHorizontal: 16, paddingBottom: 16 },
  // 15/400 with a 1.35 line height, as S-07's subtitle.
  lead: { lineHeight: 20.25, maxWidth: 330, marginBottom: 12 },
  fields: { gap: 16 },
  genderAndAge: { gap: 8 },
  // The checkbox's touch target reaches 13 above and below its box.
  consent: { marginTop: 16 - 13 },
  formError: { marginTop: 8 },
  grow: { flexGrow: 1 },
  create: { marginTop: 28 - 13 },
});
