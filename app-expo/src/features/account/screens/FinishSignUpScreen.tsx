import { useEffect, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useSignUpActions } from '../../../session/SessionProvider';
import { Button, Checkbox, Screen, Text, TextField } from '../../../ui';
import { InlineLink, TitleHeader } from '../components/AuthParts';
import { PRIVACY_URL, SIGN_UP_FAILURE_KEYS, TERMS_URL } from '../signUpMessages';

export interface FinishSignUpScreenProps {
  /** The account is created: close the sign-in flow. */
  onDone: () => void;
  /** Nothing is waiting (the app restarted, or a link opened this screen): back to Sign in. */
  onStartAgain: () => void;
  /** The back arrow: leave without creating the account. */
  onBack: () => void;
}

function openLink(url: string) {
  void Linking.openURL(url).catch(() => undefined);
}

/**
 * The last step of "Continue with Google" for an account that is new to Shazlo: the person is signed
 * in with Google already, and adds the first name and accepts the terms. There is no design screen
 * for it; it is made of the "Create account" screen's parts, so it looks the same.
 */
export function FinishSignUpScreen({ onDone, onStartAgain, onBack }: FinishSignUpScreenProps) {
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
        <TitleHeader title={t('finishSignUp.title')} backLabel={t('common.back')} onBack={onBack} />
        <View style={styles.form}>
          <Text variant="body" color="textSecondary">
            {t('finishSignUp.interrupted')}
          </Text>
          <View style={styles.grow} />
          <Button label={t('finishSignUp.startAgain')} onPress={onStartAgain} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <TitleHeader title={t('finishSignUp.title')} backLabel={t('common.back')} onBack={onBack} />
      <View style={styles.form}>
        <Text variant="body" color="textSecondary">
          {t('finishSignUp.body')}
        </Text>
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
            <InlineLink label={t('signUp.terms')} onPress={() => openLink(TERMS_URL)} />
            {t('signUp.and')}
            <InlineLink label={t('signUp.privacy')} onPress={() => openLink(PRIVACY_URL)} />.
          </Text>
        </View>
        {error ? (
          <Text variant="caption" color="danger" accessibilityRole="alert">
            {t(error)}
          </Text>
        ) : null}
        <View style={styles.grow} />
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

// The "Create account" screen's spacing.
const styles = StyleSheet.create({
  form: { flexGrow: 1, gap: 8, paddingTop: 8, paddingBottom: 12 },
  consent: { flexDirection: 'row', alignItems: 'flex-start', marginLeft: -13 },
  consentText: { flex: 1, lineHeight: 20, paddingTop: 13 },
  grow: { flexGrow: 1 },
});
