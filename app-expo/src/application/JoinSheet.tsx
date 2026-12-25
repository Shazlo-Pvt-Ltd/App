import { useRouter } from 'expo-router';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { SIGN_UP_FAILURE_KEYS } from '../features/account';
import { useTranslation } from '../lib/i18n';
import { useSignUpActions } from '../session/SessionProvider';
import { BottomSheet, Button, Icon, makeStyles, MIN_TOUCH_TARGET_DP, Text } from '../ui';

interface JoinSheetValue {
  /** Shows the sheet over whatever is on screen. */
  open: () => void;
}

const JoinSheetContext = createContext<JoinSheetValue | null>(null);

/**
 * The Join Shazlo sheet (S-09). It opens wherever a guest is stopped: a swipe on Discover, a Liked
 * or product button, and the account gates (bag, checkout, closets, orders, addresses). The app
 * renders it once, above every screen, and a route passes `useJoinSheet().open` down as the
 * screen's onJoin.
 *
 * Create account and Sign in close it and open their flow. Continue with Google runs here: signed
 * in, the sheet closes and the person stays where they were; a new Google account goes on to its
 * details; a failure shows its message in the sheet; closing Google's picker leaves the sheet open.
 * Keep browsing, a tap on the scrim and Android's Back close it, but not while Google is in flight.
 */
export function JoinSheetProvider({ children }: { children: ReactNode }) {
  const styles = useStyles();
  const { t } = useTranslation();
  const router = useRouter();
  const signUp = useSignUpActions();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);

  const open = useCallback(() => {
    setErrorKey(null);
    setVisible(true);
  }, []);
  const value = useMemo(() => ({ open }), [open]);

  function close(): void {
    setVisible(false);
  }

  function goTo(path: '/sign-up' | '/sign-in'): void {
    close();
    router.push(path);
  }

  /** The same "Continue with Google" as on Sign in and sign-up. */
  async function continueWithGoogle(): Promise<void> {
    setBusy(true);
    setErrorKey(null);
    try {
      const outcome = await signUp.continueWithGoogle();
      if (outcome.outcome === 'signed_in') close();
      else if (outcome.outcome === 'needs_details') {
        close();
        router.push('/finish-sign-up');
      } else if (outcome.outcome === 'failed') setErrorKey(SIGN_UP_FAILURE_KEYS[outcome.failure]);
    } catch {
      // The actions report failures as outcomes; this only keeps the sheet from staying busy.
      setErrorKey(SIGN_UP_FAILURE_KEYS.unknown);
    } finally {
      setBusy(false);
    }
  }

  return (
    <JoinSheetContext.Provider value={value}>
      {children}
      <BottomSheet
        visible={visible}
        onClose={close}
        dismissable={!busy}
        accessibilityLabel={t('joinSheet.title')}
        testID="join-sheet"
      >
        <View style={styles.content}>
          <View style={styles.circle} testID="join-sheet-circle">
            <Icon name="bag" size={26} weight={1.8} color="textPrimary" testID="join-sheet-bag" />
          </View>
          <Text variant="pageTitle" accessibilityRole="header" style={[styles.centered, styles.title]}>
            {t('joinSheet.title')}
          </Text>
          <Text variant="body" color="textSecondary" style={[styles.centered, styles.body]}>
            {t('joinSheet.body')}
          </Text>
          <Button
            label={t('joinSheet.createAccount')}
            disabled={busy}
            onPress={() => goTo('/sign-up')}
            style={styles.create}
          />
          <Button
            label={t('joinSheet.google')}
            variant="secondary"
            size="medium"
            busy={busy}
            onPress={() => void continueWithGoogle()}
            style={styles.google}
          />
          {errorKey ? (
            <Text variant="bodySmall" color="danger" accessibilityRole="alert" style={[styles.centered, styles.error]}>
              {t(errorKey)}
            </Text>
          ) : null}
          <View style={styles.signInRow}>
            <Text variant="body" color="textSecondary">
              {t('joinSheet.haveAccount')}
            </Text>
            <Pressable
              accessibilityRole="link"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={() => goTo('/sign-in')}
              hitSlop={LINK_SLOP}
              style={({ pressed }) => pressed && styles.pressed}
            >
              <Text variant="body" style={styles.underlined}>
                {t('joinSheet.signIn')}
              </Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={close}
            style={({ pressed }) => [styles.keepBrowsing, pressed && styles.pressed]}
          >
            <Text variant="buttonSmall">{t('joinSheet.keepBrowsing')}</Text>
          </Pressable>
        </View>
      </BottomSheet>
    </JoinSheetContext.Provider>
  );
}

/** Opens the Join Shazlo sheet. Only routes and the application layer use it; screens get `open` as onJoin. */
export function useJoinSheet(): JoinSheetValue {
  const value = useContext(JoinSheetContext);
  if (!value) throw new Error('useJoinSheet must be used inside JoinSheetProvider');
  return value;
}

/**
 * Sign in sits on a 22 high line. Its touch area grows to 44: 13 up, which stays clear of the Google
 * button, and 9 down, where Keep browsing's starts.
 */
const LINK_SLOP = { top: 13, bottom: 9, left: 6, right: 6 };

// As in S-09, from the sheet's top: the grabber ends at 15, the circle at 33, the title at 120, the
// body at 155, Create account at 230, Google at 300, the Sign in line at 371 and Keep browsing's text
// at 417. That text is 18 high and centred in a 48 touch target (the design gives 44). The sheet ends
// 36 below the text, plus the bottom safe area. The icon circle is surface: #F2F2F4 in light, #241D19
// in dark (the S-09 dark board); everything else takes its colours from the kit.
const useStyles = makeStyles((c) => ({
  content: { paddingTop: 18, paddingBottom: 21 },
  circle: {
    alignSelf: 'center',
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
  },
  centered: { textAlign: 'center' },
  title: { marginTop: 15, paddingHorizontal: 16 },
  body: { marginTop: 8, paddingHorizontal: 40 },
  create: { marginTop: 12, marginHorizontal: 16 },
  google: { marginTop: 16, marginHorizontal: 16 },
  error: { marginTop: 12, paddingHorizontal: 16 },
  signInRow: {
    marginTop: 19,
    minHeight: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  underlined: { textDecorationLine: 'underline' },
  keepBrowsing: {
    alignSelf: 'center',
    minHeight: MIN_TOUCH_TARGET_DP,
    marginTop: 9,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
}));
