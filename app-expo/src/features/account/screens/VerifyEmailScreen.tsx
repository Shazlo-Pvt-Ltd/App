import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { useSignUpActions } from '../../../session/SessionProvider';
import type { SignUpOutcome } from '../../../session/signUpActions';
import { Button, colors, fontFamily, radii, Screen, Text } from '../../../ui';
import { SIGN_UP_FAILURE_KEYS } from '../signUpMessages';

export interface VerifyEmailScreenProps {
  /** Sign-up is complete: close. */
  onDone: () => void;
  /** Back to the sign-up form, to start again or use a different email. */
  onChangeEmail: () => void;
}

const BADGE_DP = 96;
const MAIL_ICON_DP = 44;
const INFO_ICON_DP = 16;
const BODY_MAX_WIDTH_DP = 310;

/** The design screen "Verify email" (VerifyEmail in the canvas). */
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

  const badge = (
    <View style={styles.badge}>
      <Ionicons name="mail-outline" size={MAIL_ICON_DP} color={colors.textPrimary} />
    </View>
  );

  // The password is kept in memory only, so an app restart ends the sign-up: start again.
  if (email === null) {
    return (
      <Screen>
        <View style={styles.page}>
          <View style={styles.center}>
            {badge}
            <Text variant="headline" accessibilityRole="header" style={[styles.centered, styles.title]}>
              {t('verifyEmail.title')}
            </Text>
            <Text variant="bodyLarge" color="textSecondary" style={[styles.centered, styles.body]}>
              {t('verifyEmail.interrupted')}
            </Text>
          </View>
          <Button label={t('verifyEmail.startAgain')} onPress={onChangeEmail} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={styles.page}>
        <View style={styles.center}>
          {badge}
          <Text variant="headline" accessibilityRole="header" style={[styles.centered, styles.title]}>
            {t('verifyEmail.title')}
          </Text>
          <Text variant="bodyLarge" color="textSecondary" style={[styles.centered, styles.body]}>
            {t('verifyEmail.bodyBefore')}
            <Text variant="bodyLarge" style={styles.email}>
              {email}
            </Text>
            {t('verifyEmail.bodyAfter')}
          </Text>
          <View style={styles.hint}>
            <Ionicons name="information-circle-outline" size={INFO_ICON_DP} color={colors.textTertiary} />
            <Text variant="caption" color="textTertiary">
              {t('verifyEmail.spam')}
            </Text>
          </View>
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

        <Button
          label={t('verifyEmail.verified')}
          busy={busy === 'check'}
          disabled={busy !== null}
          onPress={() => void run('check', () => signUp.checkEmailVerified())}
        />
        <Button
          label={t('verifyEmail.resend')}
          variant="secondary"
          icon="refresh"
          busy={busy === 'resend'}
          disabled={busy !== null}
          onPress={() => void run('resend', () => signUp.resendVerification())}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('verifyEmail.change')}
          accessibilityState={{ disabled: busy !== null }}
          disabled={busy !== null}
          onPress={() => void chooseDifferentEmail()}
          style={styles.textButton}
        >
          <Text variant="buttonSmall">{t('verifyEmail.change')}</Text>
        </Pressable>
      </View>
    </Screen>
  );
}

// Spacing as in the screen: 48 above, 12 between the actions, 10 inside the message block.
const styles = StyleSheet.create({
  page: { flex: 1, gap: 12, paddingTop: 32, paddingBottom: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  badge: {
    width: BADGE_DP,
    height: BADGE_DP,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { marginTop: 10 },
  body: { maxWidth: BODY_MAX_WIDTH_DP },
  email: { fontFamily: fontFamily.bold, color: colors.textPrimary },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  centered: { textAlign: 'center' },
  textButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
