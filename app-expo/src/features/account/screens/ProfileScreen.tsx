import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { useAccountActions, useSessionState } from '../../../session/SessionProvider';
import {
  Avatar,
  BottomSheet,
  Button,
  Icon,
  makeStyles,
  MIN_TOUCH_TARGET_DP,
  radii,
  SessionErrorNotice,
  Text,
  type IconName,
  useAppearance,
  useColors,
} from '../../../ui';
import { useProfileSummary, type ProfileSummary } from '../api/profile';
import { AppearanceSheet } from '../components/AppearanceSheet';
import { VersionLine } from '../components/VersionLine';
import { openExternal } from '../externalLinks';
import { PRIVACY_URL, TERMS_URL } from '../signUpMessages';

export interface ProfileScreenProps {
  /** A guest chose I have an account. */
  onSignIn: () => void;
  /** A guest chose Join Shazlo. */
  onJoin: () => void;
  onOrders: () => void;
  onAddresses: () => void;
  /** Give your feedback (S-41). */
  onFeedback: () => void;
  onAbout: () => void;
  onHelp: () => void;
  onDeleteAccount: () => void;
  /** Sign out finished: the queued swipes were sent and a fresh guest is ready. The route leaves Profile. */
  onSignedOut: () => void;
  /** Try again after a start that failed. */
  onRetrySession: () => void;
}

const AVATAR_DP = 56;
const ROW_ICON_DP = 22;
const CHEVRON_DP = 20;
const SHEET_CHEVRON_DP = 18;
/** The Delete link's touch area. Its 18-high text sits in the middle, 13 from each edge. */
const TEXT_LINK_DP = MIN_TOUCH_TARGET_DP - 4;

function Row({
  icon,
  label,
  detail,
  hint,
  last,
  disabled = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  detail?: string;
  /** What the row does, when its label does not say (screen readers). */
  hint?: string;
  last?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      accessibilityHint={hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, last ? null : styles.rowDivider]}
    >
      <Icon name={icon} size={ROW_ICON_DP} />
      <Text variant="body" style={styles.rowLabel}>
        {label}
      </Text>
      {detail ? (
        <Text variant="bodySmall" color="textTertiary" style={styles.rowDetail}>
          {detail}
        </Text>
      ) : null}
      <Icon name="chevR" size={CHEVRON_DP} />
    </Pressable>
  );
}

/** A row of the Terms and privacy sheet: a page on the website, opened in the browser. */
function SheetLink({ label, hint, onPress }: { label: string; hint: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      style={styles.sheetRow}
    >
      <Text variant="body">{label}</Text>
      <Icon name="chevR" size={SHEET_CHEVRON_DP} color="textTertiary" />
    </Pressable>
  );
}

/**
 * The design screen "Profile" (S-40). A customer sees their initial, name and email, the account
 * card, Sign out and Delete my account. The screen has no visible title; screen readers still get a
 * "Profile" heading first. A guest (no design) sees a Profile title with Join Shazlo and I have an
 * account in their place, and the same card. While the session starts they wait for it, and when it
 * could not start they say so with Try again: a signed-in person is never shown as a guest.
 *
 * Sign out waits for the whole sequence: queued swipes are sent (up to 3 s), the account is dropped
 * and a fresh guest boots. The button stays busy, the rows do not open, and the screen keeps what it
 * showed until then, then onSignedOut lets the route leave for Welcome.
 */
export function ProfileScreen(props: ProfileScreenProps) {
  const {
    onSignIn,
    onJoin,
    onOrders,
    onAddresses,
    onFeedback,
    onAbout,
    onHelp,
    onDeleteAccount,
    onSignedOut,
    onRetrySession,
  } = props;
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const session = useSessionState();
  const actions = useAccountActions();
  const isCustomer = session.status === 'customer';
  const leaving = session.status === 'leaving';
  const summary = useProfileSummary(isCustomer);
  const [signingOut, setSigningOut] = useState(false);
  // The account's data is dropped as soon as sign-out starts; the screen keeps showing it until it is replaced.
  const [leavingAs, setLeavingAs] = useState<ProfileSummary | null>(null);
  const [termsOpen, setTermsOpen] = useState(false);
  // Light, Dark or System lives in the theme (saved on the phone), not in the route.
  const { preference } = useAppearance();
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  const signedIn = isCustomer || leaving || signingOut;
  // A sign-out is running: the screen only waits for it.
  const busy = signingOut || leaving;
  const shown = summary ?? leavingAs;

  async function signOut(): Promise<void> {
    setLeavingAs(summary);
    setSigningOut(true);
    try {
      await actions.signOut();
    } catch {
      // The sequence logs its own failures. The person stays here and can try again.
      setSigningOut(false);
      setLeavingAs(null);
      return;
    }
    // Still busy: the route's navigation replaces the screen, so the guest view never flashes.
    onSignedOut();
  }

  function openFromSheet(url: string): void {
    setTermsOpen(false);
    openExternal(url);
  }

  const addressDetail =
    shown && shown.addressCount > 0 ? t('profile.addressesSaved', { count: shown.addressCount }) : undefined;
  const avatarName = shown ? shown.firstName.trim() || (shown.email ?? '') : '';

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.body}>
        {signedIn ? (
          <>
            {/* S-40 has no visible title. The heading is for screen readers only. */}
            <Text accessibilityRole="header" numberOfLines={1} style={styles.readerOnly}>
              {t('screens.profile')}
            </Text>
            <View style={styles.identity}>
              {avatarName ? <Avatar name={avatarName} size={AVATAR_DP} /> : <View style={styles.avatarBlank} />}
              <View style={styles.names}>
                {shown?.firstName ? (
                  <Text variant="title" numberOfLines={1} style={styles.name}>
                    {shown.firstName}
                  </Text>
                ) : null}
                {shown?.email ? (
                  <Text variant="bodySmall" color="textTertiary" numberOfLines={1} style={styles.email}>
                    {shown.email}
                  </Text>
                ) : null}
              </View>
            </View>
          </>
        ) : (
          <View style={styles.guest}>
            <Text variant="title" accessibilityRole="header">
              {t('screens.profile')}
            </Text>
            {session.status === 'error' ? (
              <SessionErrorNotice offline={session.failure === 'offline'} onRetry={onRetrySession} />
            ) : session.status === 'initializing' ? (
              <ActivityIndicator color={c.brand} accessibilityLabel={t('joinGate.loading')} />
            ) : (
              <>
                <Button label={t('joinGate.joinShazlo')} onPress={onJoin} />
                <Button label={t('joinGate.haveAccount')} variant="secondary" onPress={onSignIn} />
              </>
            )}
          </View>
        )}

        {/* No row opens while signing out: the move to Welcome would replace that page, not the tabs. */}
        <View accessibilityRole="menu" accessibilityLabel={t('profile.accountMenu')} style={styles.card}>
          <Row icon="box" label={t('profile.orders')} disabled={busy} onPress={onOrders} />
          <Row icon="pin" label={t('profile.addresses')} detail={addressDetail} disabled={busy} onPress={onAddresses} />
          {/* Not in the design (profile.md): a 7th row, for guests and customers alike. */}
          <Row
            icon="contrast"
            label={t('profile.appearance')}
            detail={t(`appearance.${preference}`)}
            hint={t('profile.appearanceHint')}
            disabled={busy}
            onPress={() => setAppearanceOpen(true)}
          />
          <Row icon="chat" label={t('profile.feedback')} disabled={busy} onPress={onFeedback} />
          <Row icon="info" label={t('profile.about')} disabled={busy} onPress={onAbout} />
          <Row icon="help" label={t('profile.help')} disabled={busy} onPress={onHelp} />
          <Row
            icon="doc"
            label={t('profile.termsAndPrivacy')}
            last
            disabled={busy}
            onPress={() => setTermsOpen(true)}
          />
        </View>

        {signedIn ? (
          <Button
            label={t('profile.signOut')}
            variant="secondary"
            size="medium"
            icon="signout"
            busy={signingOut}
            disabled={leaving}
            onPress={() => void signOut()}
            style={styles.signOut}
          />
        ) : null}

        <View style={styles.grow} />

        <View style={styles.footer}>
          {signedIn ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !isCustomer }}
              disabled={!isCustomer}
              onPress={onDeleteAccount}
              style={styles.textLink}
            >
              <Text variant="buttonSmall" color="danger" style={styles.underline}>
                {t('profile.deleteAccount')}
              </Text>
            </Pressable>
          ) : null}
          <VersionLine style={signedIn ? styles.versionUnderLink : null} />
        </View>
      </ScrollView>

      <BottomSheet
        visible={termsOpen}
        onClose={() => setTermsOpen(false)}
        accessibilityLabel={t('profile.termsAndPrivacy')}
        testID="terms-sheet"
      >
        <View style={styles.sheetContent}>
          <Text variant="heading" accessibilityRole="header">
            {t('profile.termsAndPrivacy')}
          </Text>
          <View style={styles.sheetLinks}>
            <SheetLink
              label={t('profile.terms')}
              hint={t('profile.opensInBrowser')}
              onPress={() => openFromSheet(TERMS_URL)}
            />
            <SheetLink
              label={t('profile.privacy')}
              hint={t('profile.opensInBrowser')}
              onPress={() => openFromSheet(PRIVACY_URL)}
            />
          </View>
        </View>
      </BottomSheet>

      <AppearanceSheet visible={appearanceOpen} onClose={() => setAppearanceOpen(false)} />
    </SafeAreaView>
  );
}

// Positions as in S-40 from the top of the safe area: the identity row at 24, the card at 100,
// Sign out 18 below the card, and the version 15 above the tab bar. The card's 1 border sits inside
// the design's 16 and 18 insets, so the row padding gives it back.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  body: { flexGrow: 1, paddingTop: 24, paddingHorizontal: 16, paddingBottom: 15 },
  readerOnly: { position: 'absolute', top: 0, left: 0, width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  identity: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  avatarBlank: { width: AVATAR_DP, height: AVATAR_DP, borderRadius: radii.pill, backgroundColor: c.avatar },
  // The name's box starts 6 below the avatar's top, and the email 3 below the name.
  names: { flex: 1, marginTop: 6 },
  name: { letterSpacing: 0 },
  email: { marginTop: 3, lineHeight: 17 },
  guest: { gap: 12 },
  card: {
    marginTop: 20,
    backgroundColor: c.card,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: c.border,
    overflow: 'hidden',
  },
  // 56 high, plus the 1 divider under every row but the last.
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingLeft: 15, paddingRight: 17 },
  rowDivider: { minHeight: 57, borderBottomWidth: 1, borderBottomColor: c.border },
  rowLabel: { flex: 1, marginLeft: 14 },
  rowDetail: { marginLeft: 8, marginRight: 10 },
  signOut: { marginTop: 18 },
  grow: { flexGrow: 1, minHeight: 24 },
  footer: { alignItems: 'center' },
  textLink: { minHeight: TEXT_LINK_DP, justifyContent: 'center', paddingHorizontal: 16 },
  underline: { textDecorationLine: 'underline' },
  // 20 below the Delete text, which sits 13 above the bottom of its touch area.
  versionUnderLink: { marginTop: 7 },
  // No design: the sheets' insets (16 at the sides, the title 11 under the grabber, 24 at the bottom)
  // and About us' link rows.
  sheetContent: { paddingTop: 11, paddingHorizontal: 16, paddingBottom: 24 },
  sheetLinks: { marginTop: 12, borderTopWidth: 1, borderTopColor: c.border },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
}));
