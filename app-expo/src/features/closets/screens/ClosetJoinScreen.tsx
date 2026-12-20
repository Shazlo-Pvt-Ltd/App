import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { useTranslation } from '../../../lib/i18n';
import { accountAccess } from '../../../session/domain/session';
import { useSessionState } from '../../../session/SessionProvider';
import { Button, colors, fontFamily, Text } from '../../../ui';
import { CLOSETS_MAX } from '../api/closets';
import { useClosetInvite, useClosetJoin } from '../api/join';
import { initial } from '../domain/closetCard';

export interface ClosetJoinScreenProps {
  token: string;
  /** Opened the closet once joined. */
  onJoined: (closetId: string) => void;
  /** A guest: sign up or sign in first, then come back here. */
  onJoin: () => void;
  /** Close and Not now. */
  onClose: () => void;
}

const CLOSE_ICON_DP = 24;
const TILE_ICON_DP = 22;
const NOTICE_MS = 4_000;
const MEMBERS_MAX = 20;

/**
 * A closet invite, opened from its link (design screen "ClosetJoin"): the closet's cover with
 * the inviter's initial, "{name} invited you!", the closet's name, its items and people, then
 * Join closet and Not now. Anyone can see this; joining needs an account, so a guest joins
 * Shazlo first and comes back here, the link's token still in the address.
 *
 * Left out of the design on purpose: the row of members' initials, as Core shows no one's
 * details but the inviter's first name before joining.
 */
export function ClosetJoinScreen({ token, onJoined, onJoin, onClose }: ClosetJoinScreenProps) {
  const { t } = useTranslation();
  const state = useClosetInvite(token);
  const join = useClosetJoin();
  const access = accountAccess(useSessionState());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  async function onJoinPress(): Promise<void> {
    if (access !== 'allowed') return onJoin();
    setBusy(true);
    try {
      onJoined(await join(token));
    } catch (raw) {
      const error = toAppError(raw);
      const code = error.kind === 'core' ? error.code : null;
      if (code === 'not_found') setNotice(t('closetJoin.gone'));
      else if (code === 'closet_full') setNotice(t('closetJoin.full', { max: MEMBERS_MAX }));
      else if (code === 'closet_limit') setNotice(t('closetJoin.limit', { max: CLOSETS_MAX }));
      else setNotice(t(error.kind === 'network' ? 'closetJoin.lost' : 'closetJoin.failed'));
    } finally {
      setBusy(false);
    }
  }

  function body() {
    if (state.kind === 'loading') {
      return (
        <View style={styles.center}>
          <ActivityIndicator color={colors.brand} testID="closet-join-loading" />
        </View>
      );
    }
    if (state.kind !== 'ready') {
      return (
        <View style={styles.center}>
          <Text variant="title" accessibilityRole="header" style={styles.centered}>
            {t(state.kind === 'gone' ? 'closetJoin.goneTitle' : 'closetJoin.loadFailed')}
          </Text>
          {state.kind === 'gone' ? (
            <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
              {t('closetJoin.gone')}
            </Text>
          ) : null}
          <View style={styles.actions}>
            {state.kind === 'failed' ? (
              <Button label={t('closetJoin.tryAgain')} variant="secondary" onPress={state.retry} />
            ) : null}
            <Button label={t('closetJoin.openShazlo')} onPress={onClose} />
          </View>
        </View>
      );
    }
    const { invite } = state;
    const tiles = Array.from({ length: 4 }, (_, index) => invite.previews[index] ?? null);
    return (
      <>
        <View style={styles.center}>
          <View>
            <View style={styles.cover}>
              {tiles.map((url, index) =>
                url ? (
                  <Image key={index} source={{ uri: url }} contentFit="cover" style={styles.tile} />
                ) : (
                  <View key={index} style={[styles.tile, styles.blank]}>
                    <Ionicons name="image-outline" size={TILE_ICON_DP} color={colors.textTertiary} />
                  </View>
                ),
              )}
            </View>
            {invite.inviterFirstName ? (
              <View style={styles.inviter} accessible={false}>
                <NativeText style={styles.inviterText}>{initial(invite.inviterFirstName)}</NativeText>
              </View>
            ) : null}
          </View>
          <NativeText style={styles.invited}>
            {invite.inviterFirstName
              ? t('closetJoin.invited', { name: invite.inviterFirstName })
              : t('closetJoin.invitedNoName')}
          </NativeText>
          <NativeText style={styles.name} accessibilityRole="header" numberOfLines={2}>
            {invite.closetName}
          </NativeText>
          <NativeText style={styles.meta}>
            {t('closetJoin.meta', {
              items: t('closetJoin.items', { count: invite.itemCount }),
              people: t('closetJoin.people', { count: invite.memberCount }),
            })}
          </NativeText>
          <NativeText style={styles.body}>
            {t(invite.role === 'VIEWER' ? 'closetJoin.bodyView' : 'closetJoin.bodyEdit')}
          </NativeText>
        </View>
        <View style={styles.buttons}>
          <Button
            label={t(access === 'join' ? 'closetJoin.joinAsGuest' : 'closetJoin.join')}
            busy={busy || access === 'waiting'}
            disabled={busy || access === 'waiting'}
            onPress={() => void onJoinPress()}
          />
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.notNow}>
            <NativeText style={styles.notNowText}>{t('closetJoin.notNow')}</NativeText>
          </Pressable>
        </View>
      </>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closetJoin.close')}
          onPress={onClose}
          style={styles.close}
        >
          <Ionicons name="close" size={CLOSE_ICON_DP} color={colors.textPrimary} />
        </Pressable>
      </View>
      <View style={styles.content}>{body()}</View>
      {notice ? (
        <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
          <Text variant="caption" color="textOnBrand" style={styles.centered}>
            {notice}
          </Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

// As in the screen: a 200 cover of four 98.5 tiles with 3 between and 20 corners, empty ones
// #F2F2F4 with a photo icon; the inviter's 56 navy circle with a white 2 ring at its bottom
// right; "{name} invited you!" 26/700 16 below; the name 30/600; items and people 14; the
// body 14 at 1.45, at most 300 wide; Join closet a 52 navy button; Not now 44 high, 14/600.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingTop: 12, paddingRight: 8, paddingLeft: 4 },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  content: { flex: 1, paddingHorizontal: 16, paddingBottom: 28, gap: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 },
  cover: {
    width: 200,
    height: 200,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 3,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: colors.background,
  },
  tile: { width: 98.5, height: 98.5 },
  blank: { backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  inviter: {
    position: 'absolute',
    right: -10,
    bottom: -10,
    width: 56,
    height: 56,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.background,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inviterText: { color: colors.textOnBrand, fontFamily: fontFamily.semibold, fontSize: 18 },
  invited: {
    marginTop: 16,
    color: colors.textPrimary,
    fontFamily: fontFamily.bold,
    fontSize: 26,
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  name: {
    color: colors.textPrimary,
    fontFamily: fontFamily.semibold,
    fontSize: 30,
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  meta: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 14 },
  body: {
    marginTop: 4,
    maxWidth: 300,
    color: colors.textSecondary,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  buttons: { gap: 10 },
  actions: { alignSelf: 'stretch', gap: 10, marginTop: 8 },
  notNow: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  notNowText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  centered: { textAlign: 'center' },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 40,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 17, 17, 0.86)',
  },
});
