import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { useTranslation } from '../../../lib/i18n';
import { accountAccess } from '../../../session/domain/session';
import { useSessionState } from '../../../session/SessionProvider';
import { Avatar, Button, Icon, makeStyles, MIN_TOUCH_TARGET_DP, radii, Text, useColors } from '../../../ui';
import { CLOSETS_MAX } from '../api/closets';
import { useClosetInvite, useClosetJoin } from '../api/join';

export interface ClosetJoinScreenProps {
  token: string;
  /** Opened the closet once joined. */
  onJoined: (closetId: string) => void;
  /** A guest: join Shazlo first (the Join Shazlo sheet), then join here. */
  onJoin: () => void;
  /** Close and Not now. */
  onClose: () => void;
  /** Try again after a start that failed. */
  onRetrySession: () => void;
}

const NOTICE_MS = 4_000;
const MEMBERS_MAX = 20;

/**
 * A closet invite, opened from its link (S-27): the closet's cover with the inviter's face,
 * "{name} invited you!", the closet's name, its items and people, then Join closet and Not now.
 * Anyone can see this; joining needs an account, so a guest joins Shazlo first and comes back
 * here, the link's token still in the address.
 *
 * Left out of the design on purpose: the row of members' faces before the items and people. Core
 * shows no one's details but the inviter's first name before joining, and the design file draws
 * that row off the screen.
 */
export function ClosetJoinScreen({ token, onJoined, onJoin, onClose, onRetrySession }: ClosetJoinScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const state = useClosetInvite(token);
  const join = useClosetJoin();
  const session = useSessionState();
  const access = accountAccess(session);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  async function onJoinPress(): Promise<void> {
    // The session could not start, so the person may well be signed in: start it again, do not ask them to join.
    if (session.status === 'error') {
      setNotice(t(session.failure === 'offline' ? 'closetJoin.lost' : 'closetJoin.failed'));
      return onRetrySession();
    }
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
          <ActivityIndicator color={c.brand} testID="closet-join-loading" />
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
            <Text color="textSecondary" style={styles.centered}>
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
        <ScrollView style={styles.flex} contentContainerStyle={styles.scroll}>
          <View style={styles.aboveCover} />
          <View style={styles.coverBox}>
            <View
              style={styles.cover}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              testID="closet-join-cover"
            >
              {tiles.map((url, index) =>
                url ? (
                  <Image key={index} source={{ uri: url }} contentFit="cover" style={styles.tile} />
                ) : (
                  <View key={index} style={[styles.tile, styles.blank]}>
                    <Icon name="image" size={TILE_ICON_DP} color="textTertiary" />
                  </View>
                ),
              )}
            </View>
            {invite.inviterFirstName ? (
              <Avatar name={invite.inviterFirstName} size={54} ringColor="background" style={styles.inviter} />
            ) : null}
          </View>
          <Text variant="title" style={[styles.centered, styles.invited]}>
            {invite.inviterFirstName
              ? t('closetJoin.invited', { name: invite.inviterFirstName })
              : t('closetJoin.invitedNoName')}
          </Text>
          <Text variant="headline" accessibilityRole="header" numberOfLines={2} style={[styles.centered, styles.name]}>
            {invite.closetName}
          </Text>
          <Text color="textSecondary" style={[styles.centered, styles.meta]} testID="closet-join-meta">
            {t('closetJoin.meta', {
              items: t('closetJoin.items', { count: invite.itemCount }),
              people: t('closetJoin.people', { count: invite.memberCount }),
            })}
          </Text>
          <Text color="textSecondary" style={[styles.centered, styles.body]}>
            {t(invite.role === 'VIEWER' ? 'closetJoin.bodyView' : 'closetJoin.bodyEdit')}
          </Text>
          <View style={styles.belowBody} />
        </ScrollView>
        <View style={styles.buttons}>
          <Button
            label={t(access === 'join' ? 'closetJoin.joinAsGuest' : 'closetJoin.join')}
            busy={busy || access === 'waiting'}
            disabled={busy || access === 'waiting'}
            onPress={() => void onJoinPress()}
          />
          <Pressable accessibilityRole="button" onPress={onClose} style={styles.notNow}>
            <Text variant="buttonSmall">{t('closetJoin.notNow')}</Text>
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
          hitSlop={(MIN_TOUCH_TARGET_DP - CLOSE_BOX_DP) / 2}
          style={styles.close}
        >
          <Icon name="x" size={24} />
        </Pressable>
      </View>
      {body()}
      {notice ? (
        <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
          <Text variant="caption" color="toastText" style={styles.centered}>
            {notice}
          </Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const CLOSE_BOX_DP = 40;
const CLOSE_TOP_DP = 18;
const COVER_DP = 200;
const TILE_GAP_DP = 3;
const TILE_ICON_DP = 22;
/** Below the 58 header, the cover's top sits at y168 on the design's screen. */
const ABOVE_COVER_DP = 110;
/** From the body's last line to Join closet on the design's screen. */
const BELOW_BODY_DP = 123;
/** Not now's line (15/600, 18 high) sits in the middle of a 48 touch target, 24 below Join. */
const NOT_NOW_TEXT_DP = 18;
const NOT_NOW_SLACK_DP = (MIN_TOUCH_TARGET_DP - NOT_NOW_TEXT_DP) / 2;
/** From Not now's line to the bottom of the design's screen (y804 to 844). */
const BELOW_NOT_NOW_DP = 40;

// S-27: a 40 close box at (8,18); a 200 cover with 18 corners at y168, four 98.5 tiles 3 apart; the
// inviter's 54 face with a 3 ring, 9 past the cover's right edge and 12 below it; "{name} invited
// you!" 24/700 30 below the cover; the name 28/700 9 below; items and people 15/400 14 below; the
// body 15/400 at 1.4, at most 310 wide, 16 below; Join closet a 54 button at y708, then Not now
// 15/600 24 below it. On a taller screen the cover stays at y168; on a shorter one the gaps above
// the cover and below the body give way first, then the text scrolls.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  flex: { flex: 1 },
  header: { height: CLOSE_TOP_DP + CLOSE_BOX_DP },
  close: {
    position: 'absolute',
    top: CLOSE_TOP_DP,
    left: 8,
    width: CLOSE_BOX_DP,
    height: CLOSE_BOX_DP,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 16 },
  aboveCover: { flexGrow: ABOVE_COVER_DP, maxHeight: ABOVE_COVER_DP },
  belowBody: { flexGrow: BELOW_BODY_DP },
  coverBox: { width: COVER_DP, height: COVER_DP },
  cover: {
    width: COVER_DP,
    height: COVER_DP,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: TILE_GAP_DP,
    borderRadius: radii.tile,
    overflow: 'hidden',
    backgroundColor: c.background,
  },
  tile: { width: (COVER_DP - TILE_GAP_DP) / 2, height: (COVER_DP - TILE_GAP_DP) / 2 },
  blank: { backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' },
  inviter: { position: 'absolute', right: -9, bottom: -12 },
  centered: { textAlign: 'center' },
  // The design's invited line has no tracking, unlike the screen titles.
  invited: { marginTop: 30, letterSpacing: 0 },
  name: { marginTop: 9 },
  // The design's items and people line is 22 high.
  meta: { marginTop: 14, lineHeight: 22 },
  body: { marginTop: 16, maxWidth: 310 },
  buttons: { paddingHorizontal: 16, paddingBottom: BELOW_NOT_NOW_DP - NOT_NOW_SLACK_DP },
  notNow: {
    marginTop: 24 - NOT_NOW_SLACK_DP,
    minHeight: MIN_TOUCH_TARGET_DP,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 16 },
  actions: { alignSelf: 'stretch', gap: 10, marginTop: 8 },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 40,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    backgroundColor: c.toast,
  },
}));
