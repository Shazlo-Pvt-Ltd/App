import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { env } from '../../../lib/env';
import { useTranslation } from '../../../lib/i18n';
import { useAccountActions, useSessionState } from '../../../session/SessionProvider';
import { Button, colors, fontFamily, MIN_TOUCH_TARGET_DP, radii, Text } from '../../../ui';
import { useProfileSummary } from '../api/profile';
import { PRIVACY_URL, TERMS_URL } from '../signUpMessages';

export interface ProfileScreenProps {
  /** A guest chose to sign in to an account. */
  onSignIn: () => void;
  /** A guest chose JOIN NOW. */
  onJoin: () => void;
  onOrders: () => void;
  onAddresses: () => void;
  onAbout: () => void;
  onHelp: () => void;
  onDeleteAccount: () => void;
}

type IconName = ComponentProps<typeof Ionicons>['name'];

const AVATAR_DP = 56;
const ROW_ICON_DP = 22;
const CHEVRON_DP = 18;
const EXTERNAL_ICON_DP = 17;

function openLink(url: string) {
  void Linking.openURL(url).catch(() => undefined);
}

/** The two letters on the avatar: the first name's first letters, or the email's for a nameless account. */
function initialsOf(firstName: string, email: string | null): string {
  const source = firstName.trim() || email || '';
  return source.slice(0, 2).toUpperCase();
}

function Row({
  icon,
  label,
  detail,
  external,
  last,
  onPress,
}: {
  icon: IconName;
  label: string;
  detail?: string;
  external?: boolean;
  last?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={external ? 'link' : 'button'}
      accessibilityLabel={detail ? `${label}, ${detail}` : label}
      onPress={onPress}
      style={[styles.row, last ? null : styles.rowDivider]}
    >
      <Ionicons name={icon} size={ROW_ICON_DP} color={colors.textPrimary} />
      <Text variant="bodyLarge" style={styles.rowLabel}>
        {label}
      </Text>
      {detail ? (
        <Text variant="caption" color="textTertiary">
          {detail}
        </Text>
      ) : null}
      <Ionicons
        name={external ? 'open-outline' : 'chevron-forward'}
        size={external ? EXTERNAL_ICON_DP : CHEVRON_DP}
        color={colors.textTertiary}
      />
    </Pressable>
  );
}

/**
 * The design screen "Profile". A customer sees their name, email and Sign out, as designed. A guest
 * (no design) sees JOIN NOW and "I have an account" in their place, the join gate's parts.
 */
export function ProfileScreen(props: ProfileScreenProps) {
  const { onSignIn, onJoin, onOrders, onAddresses, onAbout, onHelp, onDeleteAccount } = props;
  const { t } = useTranslation();
  const session = useSessionState();
  const actions = useAccountActions();
  const isCustomer = session.status === 'customer';
  const summary = useProfileSummary(isCustomer);
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      await actions.signOut();
    } finally {
      setSigningOut(false);
    }
  }

  const addressDetail =
    summary && summary.addressCount > 0 ? t('profile.addressesSaved', { count: summary.addressCount }) : undefined;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.body}>
        {isCustomer || session.status === 'leaving' ? (
          <View style={styles.identity}>
            <View style={styles.avatar}>
              <Text variant="title" color="textOnBrand" style={styles.initials}>
                {summary ? initialsOf(summary.firstName, summary.email) : ''}
              </Text>
            </View>
            <View style={styles.names}>
              <Text variant="title" accessibilityRole="header">
                {summary?.firstName || t('screens.profile')}
              </Text>
              {summary?.email ? (
                <Text variant="caption" color="textSecondary">
                  {summary.email}
                </Text>
              ) : null}
            </View>
          </View>
        ) : (
          <View style={styles.guest}>
            <Text variant="title" accessibilityRole="header">
              {t('screens.profile')}
            </Text>
            <Button label={t('joinGate.join')} variant="accent" onPress={onJoin} />
            <Pressable accessibilityRole="link" onPress={onSignIn} style={styles.textLink}>
              <Text variant="body" color="textSecondary" style={styles.medium}>
                {t('joinGate.haveAccount')}
              </Text>
            </Pressable>
          </View>
        )}

        <View accessibilityRole="menu" accessibilityLabel={t('profile.accountMenu')} style={styles.card}>
          <Row icon="cube-outline" label={t('profile.orders')} onPress={onOrders} />
          <Row icon="location-outline" label={t('profile.addresses')} detail={addressDetail} onPress={onAddresses} />
          <Row icon="information-circle-outline" label={t('profile.about')} onPress={onAbout} />
          <Row icon="help-circle-outline" label={t('profile.help')} onPress={onHelp} />
          <Row icon="document-text-outline" label={t('profile.terms')} external onPress={() => openLink(TERMS_URL)} />
          <Row
            icon="lock-closed-outline"
            label={t('profile.privacy')}
            external
            last
            onPress={() => openLink(PRIVACY_URL)}
          />
        </View>

        {isCustomer || session.status === 'leaving' ? (
          <Button
            label={t('profile.signOut')}
            variant="secondary"
            icon="log-out-outline"
            busy={signingOut}
            disabled={session.status === 'leaving'}
            onPress={() => void signOut()}
          />
        ) : null}

        <View style={styles.grow} />

        <View style={styles.footer}>
          {isCustomer ? (
            <Pressable accessibilityRole="button" onPress={onDeleteAccount} style={styles.textLink}>
              <Text variant="buttonSmall" color="danger" style={styles.underline}>
                {t('profile.deleteAccount')}
              </Text>
            </Pressable>
          ) : null}
          <Text style={styles.version}>{t('profile.version', { version: env().appVersion })}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// Spacing as in the screen: 24 16 16 around, 18 between blocks, 14 inside the header and rows.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  body: { flexGrow: 1, gap: 18, paddingTop: 24, paddingHorizontal: 16, paddingBottom: 16 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: {
    width: AVATAR_DP,
    height: AVATAR_DP,
    borderRadius: radii.pill,
    backgroundColor: colors.brandDeep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: { fontSize: 20, lineHeight: 24 },
  names: { flex: 1, gap: 2 },
  guest: { gap: 12 },
  card: { borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 56,
    paddingHorizontal: 16,
    backgroundColor: colors.background,
  },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowLabel: { flex: 1 },
  grow: { flexGrow: 1 },
  footer: { alignItems: 'center', gap: 6 },
  textLink: { minHeight: MIN_TOUCH_TARGET_DP - 4, justifyContent: 'center', paddingHorizontal: 16 },
  underline: { textDecorationLine: 'underline' },
  medium: { fontFamily: fontFamily.medium },
  // The design sets the version in a monospaced face; Android's own monospace stands in for it.
  version: { fontFamily: 'monospace', fontSize: 11, color: colors.textTertiary },
});
