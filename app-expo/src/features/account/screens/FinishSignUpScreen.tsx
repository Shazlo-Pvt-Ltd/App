import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useSignUpActions } from '../../../session/SessionProvider';
import { Button, Checkbox, Screen, spacing, Text, TextField } from '../../../ui';
import { PRIVACY_URL, SIGN_UP_FAILURE_KEYS, TERMS_URL } from '../signUpMessages';

export interface FinishSignUpScreenProps {
  /** The account is created: close the sign-in flow. */
  onDone: () => void;
  /** Nothing is waiting (the app restarted, or a link opened this screen): back to Sign in. */
  onStartAgain: () => void;
}

function openLink(url: string) {
  void Linking.openURL(url).catch(() => undefined);
}

/**
 * The last step of "Continue with Google" for an account that is new to Shazlo: the person is signed
 * in with Google already, and adds the first name and accepts the terms. Not in the designs; it
 * follows the sign-up screen's look.
 */
export function FinishSignUpScreen({ onDone, onStartAgain }: FinishSignUpScreenProps) {
  const { t } = useTranslation();
  const signUp = useSignUpActions();
  const suggested = signUp.pendingGoogleFirstName();
  const [firstName, setFirstName] = useState(suggested ?? '');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Leaving the screen without finishing (Back) drops the waiting sign-up. After finishing, this does nothing.
  useEffect(() => () => signUp.abandonGoogleSignUp(), [signUp]);

  async function finish() {
    setBusy(true);
    setError(null);
    const outcome = await signUp.finishGoogleSignUp({ firstName, acceptedTerms });
    setBusy(false);
    if (outcome.outcome === 'completed') onDone();
    else if (outcome.outcome === 'failed') setError(SIGN_UP_FAILURE_KEYS[outcome.failure]);
  }

  if (suggested === null) {
    return (
      <Screen>
        <View style={styles.form}>
          <Text variant="title" accessibilityRole="header">
            {t('finishSignUp.title')}
          </Text>
          <Text variant="body" color="textSecondary">
            {t('finishSignUp.interrupted')}
          </Text>
          <Button label={t('finishSignUp.startAgain')} onPress={onStartAgain} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <View style={styles.form}>
        <View style={styles.heading}>
          <Text variant="title" accessibilityRole="header">
            {t('finishSignUp.title')}
          </Text>
          <Text variant="body" color="textSecondary">
            {t('finishSignUp.body')}
          </Text>
        </View>

        <TextField
          label={t('signUp.firstName')}
          value={firstName}
          onChangeText={setFirstName}
          autoCapitalize="words"
          autoComplete="given-name"
          textContentType="givenName"
          editable={!busy}
        />

        <View style={styles.consent}>
          <Checkbox
            checked={acceptedTerms}
            onChange={setAcceptedTerms}
            accessibilityLabel={t('signUp.agreeLabel')}
            disabled={busy}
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

        {error ? (
          <Text variant="caption" color="danger" accessibilityRole="alert">
            {t(error)}
          </Text>
        ) : null}

        <Button
          label={t('finishSignUp.submit')}
          busy={busy}
          disabled={busy || firstName.trim() === '' || !acceptedTerms}
          onPress={() => void finish()}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.lg },
  heading: { gap: spacing.xs },
  consent: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  consentText: { flex: 1 },
});
