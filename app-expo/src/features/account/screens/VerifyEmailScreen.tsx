import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useSignUpActions } from '../../../session/SessionProvider';
import type { SignUpOutcome } from '../../../session/signUpActions';
import { Button, Screen, spacing, Text } from '../../../ui';
import { SIGN_UP_FAILURE_KEYS } from '../signUpMessages';

export interface VerifyEmailScreenProps {
  /** Sign-up is complete: close. */
  onDone: () => void;
  /** Back to the sign-up form, to start again or use a different email. */
  onChangeEmail: () => void;
}

export function VerifyEmailScreen({ onDone, onChangeEmail }: VerifyEmailScreenProps) {
  const { t } = useTranslation();
  const signUp = useSignUpActions();
  const email = signUp.pendingEmail();
  const [busy, setBusy] = useState<'check' | 'resend' | null>(null);
  const [message, setMessage] = useState<{ key: string; kind: 'info' | 'error' } | null>(null);

  async function run(which: 'check' | 'resend', attempt: () => Promise<SignUpOutcome>) {
    setBusy(which);
    setMessage(null);
    const outcome = await attempt();
    setBusy(null);
    switch (outcome.outcome) {
      case 'completed':
        return onDone();
      case 'verification_sent':
        return setMessage({ key: 'verifyEmail.sentAgain', kind: 'info' });
      case 'not_verified':
        return setMessage({ key: 'verifyEmail.notVerified', kind: 'error' });
      case 'failed':
        return setMessage({ key: SIGN_UP_FAILURE_KEYS[outcome.failure], kind: 'error' });
      default:
        return undefined;
    }
  }

  async function chooseDifferentEmail() {
    await signUp.changeEmail();
    onChangeEmail();
  }

  // The password is kept in memory only, so an app restart ends the sign-up: start again.
  if (email === null) {
    return (
      <Screen>
        <View style={styles.center}>
          <Text variant="title" accessibilityRole="header" style={styles.centered}>
            {t('verifyEmail.title')}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.centered}>
            {t('verifyEmail.interrupted')}
          </Text>
        </View>
        <Button label={t('verifyEmail.startAgain')} onPress={onChangeEmail} />
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={styles.center}>
        <Text variant="title" accessibilityRole="header" style={styles.centered}>
          {t('verifyEmail.title')}
        </Text>
        <Text variant="body" color="textSecondary" style={styles.centered}>
          {t('verifyEmail.body', { email })}
        </Text>
        <Text variant="caption" color="textSecondary" style={styles.centered}>
          {t('verifyEmail.spam')}
        </Text>
        {message ? (
          <Text
            variant="caption"
            color={message.kind === 'error' ? 'danger' : 'success'}
            accessibilityRole="alert"
            style={styles.centered}
          >
            {t(message.key)}
          </Text>
        ) : null}
      </View>

      <View style={styles.actions}>
        <Button
          label={t('verifyEmail.verified')}
          busy={busy === 'check'}
          disabled={busy !== null}
          onPress={() => void run('check', () => signUp.checkEmailVerified())}
        />
        <Button
          label={t('verifyEmail.resend')}
          variant="secondary"
          busy={busy === 'resend'}
          disabled={busy !== null}
          onPress={() => void run('resend', () => signUp.resendVerification())}
        />
        <Button
          label={t('verifyEmail.change')}
          variant="secondary"
          disabled={busy !== null}
          onPress={() => void chooseDifferentEmail()}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  centered: { textAlign: 'center' },
  actions: { gap: spacing.md },
});
