import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { useSignUpActions } from '../../../session/SessionProvider';
import type { SignUpOutcome } from '../../../session/signUpActions';
import { Button, fontFamily, Icon, makeStyles, MIN_TOUCH_TARGET_DP, radii, Text } from '../../../ui';
import { ConsentRow } from '../components/AuthParts';
import { SIGN_UP_FAILURE_KEYS } from '../signUpMessages';

export interface VerifyEmailScreenProps {
  /** Sign-up is complete: close. */
  onDone: () => void;
  /** Back to the sign-up form, to start again or use a different email. */
  onChangeEmail: () => void;
}

const BADGE_DP = 96;
const MAIL_ICON_DP = 32;
const INFO_ICON_DP = 15;
const BODY_MAX_WIDTH_DP = 310;
/** "Use a different email" is a text button with a 44 hit area, as in the design. */
const TEXT_BUTTON_HEIGHT_DP = 44;

/** The page without a header: clear of the system bars, 16 in from the sides. */
function Page({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.page}>{children}</View>
    </SafeAreaView>
  );
}

const TERMS_CHANGED = { key: SIGN_UP_FAILURE_KEYS.consent_outdated } as const;

/**
 * The design screen S-08 "Check your inbox". If the terms changed after the person accepted them on the
 * form, Core refuses the sign-up: the screen then shows the terms box again (with the links), and
 * "I have verified my email" waits until the person ticks it.
 */
export function VerifyEmailScreen({ onDone, onChangeEmail }: VerifyEmailScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const signUp = useSignUpActions();
  const email = signUp.pendingEmail();
  const mustAcceptTerms = signUp.mustAcceptTermsAgain();
  const [acceptedAgain, setAcceptedAgain] = useState(false);
  const [busy, setBusy] = useState<'check' | 'resend' | null>(null);
  // What the last check or resend said. Why the terms box is there is said apart, for as long as it is.
  const [message, setMessage] = useState<{ key: string; kind: 'info' | 'error' } | null>(null);

  // Leaving the screen without finishing (Back) drops the waiting sign-up, so the person can sign in
  // instead. After finishing, or Use a different email, this does nothing.
  useEffect(() => () => signUp.abandonEmailSignUp(), [signUp]);

  async function run(which: 'check' | 'resend', attempt: () => Promise<SignUpOutcome>) {
    setBusy(which);
    setMessage(null);
    const outcome = await attempt();
    setBusy(null);
    // Newer terms than the ones accepted: the box starts unticked, so only the person can accept them.
    if (outcome.outcome === 'failed' && outcome.failure === 'consent_outdated') setAcceptedAgain(false);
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
      <Icon name="mail" size={MAIL_ICON_DP} />
    </View>
  );

  // The password is kept in memory only, so an app restart ends the sign-up: start again.
  if (email === null) {
    return (
      <Page>
        <View style={styles.center}>
          {badge}
          <Text variant="headlineSmall" accessibilityRole="header" style={[styles.centered, styles.title]}>
            {t('verifyEmail.title')}
          </Text>
          <Text variant="body" color="textSecondary" style={[styles.centered, styles.body]}>
            {t('verifyEmail.interrupted')}
          </Text>
        </View>
        <Button label={t('verifyEmail.startAgain')} onPress={onChangeEmail} />
      </Page>
    );
  }

  return (
    <Page>
      <View style={styles.center}>
        {badge}
        <Text variant="headlineSmall" accessibilityRole="header" style={[styles.centered, styles.title]}>
          {t('verifyEmail.title')}
        </Text>
        <Text variant="body" color="textSecondary" style={[styles.centered, styles.body]}>
          {t('verifyEmail.bodyBefore')}
          <Text variant="body" color="textSecondary" style={styles.email}>
            {email}
          </Text>
          {t('verifyEmail.bodyAfter')}
        </Text>
        <View style={styles.hint}>
          <Icon name="info" size={INFO_ICON_DP} color="textTertiary" />
          <Text variant="caption" color="textTertiary">
            {t('verifyEmail.spam')}
          </Text>
        </View>
        {mustAcceptTerms && message?.key !== TERMS_CHANGED.key ? (
          <Text variant="caption" color="danger" accessibilityRole="alert" style={[styles.centered, styles.message]}>
            {t(TERMS_CHANGED.key)}
          </Text>
        ) : null}
        {message ? (
          <Text
            variant="caption"
            color={message.kind === 'error' ? 'danger' : 'success'}
            accessibilityRole="alert"
            style={[styles.centered, styles.message]}
          >
            {t(message.key)}
          </Text>
        ) : null}
      </View>

      {mustAcceptTerms ? (
        <View style={styles.consent}>
          <ConsentRow checked={acceptedAgain} onChange={setAcceptedAgain} disabled={busy !== null} />
        </View>
      ) : null}
      <Button
        label={t('verifyEmail.verified')}
        busy={busy === 'check'}
        disabled={busy !== null || (mustAcceptTerms && !acceptedAgain)}
        onPress={() =>
          void run('check', () => signUp.checkEmailVerified({ acceptedTerms: mustAcceptTerms && acceptedAgain }))
        }
      />
      <Button
        label={t('verifyEmail.resend')}
        variant="secondary"
        size="medium"
        labelVariant="buttonSmall"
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
        // 44 high, so it keeps the 48 touch target.
        hitSlop={(MIN_TOUCH_TARGET_DP - TEXT_BUTTON_HEIGHT_DP) / 2}
        style={styles.textButton}
      >
        <Text variant="buttonSmall">{t('verifyEmail.change')}</Text>
      </Pressable>
    </Page>
  );
}

// Spacing as in S-08: the circle, the title 22 below it, the text 11 below that and the spam line 14
// below the text, centred above the buttons; 12 between the buttons, the text button 15 under them and
// 23 above the bottom edge.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  page: { flex: 1, gap: 12, paddingTop: 48, paddingHorizontal: 16, paddingBottom: 23 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  badge: {
    width: BADGE_DP,
    height: BADGE_DP,
    borderRadius: radii.pill,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { marginTop: 22 },
  // 15/400 with a 1.45 line height, at most 310 wide; the email in 700, in the same colour.
  body: { marginTop: 11, maxWidth: BODY_MAX_WIDTH_DP, lineHeight: 21.75 },
  email: { fontFamily: fontFamily.bold },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 14 },
  message: { marginTop: 12 },
  // The checkbox's touch target reaches 13 above and below its box, as on S-07.
  consent: { marginBottom: 12 - 13 },
  centered: { textAlign: 'center' },
  textButton: { minHeight: TEXT_BUTTON_HEIGHT_DP, marginTop: 15 - 12, alignItems: 'center', justifyContent: 'center' },
}));
