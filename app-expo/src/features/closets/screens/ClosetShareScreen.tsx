import { useApolloClient, useQuery } from '@apollo/client/react';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import {
  Avatar,
  Button,
  Divider,
  fontFamily,
  makeStyles,
  MIN_TOUCH_TARGET_DP,
  Pill,
  radii,
  RadioRow,
  ScreenHeader,
  Text,
  type PillTone,
} from '../../../ui';
import { CLOSET_INVITE, CLOSET_INVITE_REVOKE, SHARE_CONFIG, useCloset } from '../api/closet';
import { coverPhotos } from '../domain/closetCard';
import { canEdit, myRole, type ClosetRole } from '../domain/closetDetail';

export interface ClosetShareScreenProps {
  closetId: string;
  onBack: () => void;
}

const NOTICE_MS = 3_000;
const INVITES_MAX = 10;

type JoinRole = 'EDITOR' | 'VIEWER';

/** Each role's pill: the owner's in the brand tint, an editor's grey, a viewer's gold with an eye. */
const PILLS: Record<ClosetRole, { tone: PillTone; icon?: 'eye' }> = {
  OWNER: { tone: 'brand' },
  EDITOR: { tone: 'neutral' },
  VIEWER: { tone: 'viewer', icon: 'eye' },
};

/** Stands in for the closet's name while the body's bold markup is split, so no name can break it. */
const NAME_SLOT = '\u0000name\u0000';

/**
 * A translated sentence cut at its `<b>…</b>` marks, each part with whether it is bold. Pure.
 * The name goes in after the cut, so a closet called "<b>" stays plain text.
 */
function boldParts(sentence: string, name: string): { text: string; bold: boolean }[] {
  return sentence
    .split(/<b>(.*?)<\/b>/)
    .map((text, index) => ({ text: text.split(NAME_SLOT).join(name), bold: index % 2 === 1 }))
    .filter((part) => part.text !== '');
}

/**
 * Share closet (S-26): the cover, "Shop together!" and what joining allows, who may do what once
 * they join (Edit or View), Share invite link (a new link from Core, through the phone's share
 * menu), the people in it with their roles, and Turn off invite links (the design's "Turn off this
 * link": it turns off every live link of the closet, so it is named for what it does).
 *
 * The design has one link that lets people edit. The Edit / View choice stays, so a view-only link
 * can still be made, and the body always says what the chosen role allows.
 *
 * Owners and editors make links; only the owner turns them off; a viewer sees the people only.
 * The link's token is never logged.
 */
export function ClosetShareScreen({ closetId, onBack }: ClosetShareScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const client = useApolloClient();
  const { state } = useCloset(closetId);
  const config = useQuery(SHARE_CONFIG);
  const [role, setRole] = useState<JoinRole>('EDITOR');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const closet = state.kind === 'ready' ? state.closet : null;
  const meId = state.kind === 'ready' ? state.meId : '';
  const mine = closet ? myRole(closet.members, meId) : null;
  const webBase = config.data?.publicConfig.webBaseUrl ?? null;

  async function share(): Promise<void> {
    if (!closet || !webBase) return;
    setBusy(true);
    try {
      const { data } = await client.mutate({ mutation: CLOSET_INVITE, variables: { closetId, role } });
      if (!data)
        throw new AppError({ kind: 'unexpected', code: 'no_data', message: 'closetInvite answered without data' });
      const url = `${webBase.replace(/\/$/, '')}/c/${data.closetInvite}`;
      await Share.share({ message: t('closetShare.message', { name: closet.name, url }) });
    } catch (raw) {
      const error = toAppError(raw);
      setNotice(
        error.kind === 'core' && error.code === 'too_many_invites'
          ? t('closetShare.tooMany', { max: INVITES_MAX })
          : t(error.kind === 'network' ? 'closetShare.lost' : 'closetShare.failed'),
      );
    } finally {
      setBusy(false);
    }
  }

  function turnOff(): void {
    Alert.alert(t('closetShare.turnOffTitle'), t('closetShare.turnOffBody'), [
      { text: t('closetShare.keep'), style: 'cancel' },
      {
        text: t('closetShare.turnOffConfirm'),
        style: 'destructive',
        onPress: () =>
          void client.mutate({ mutation: CLOSET_INVITE_REVOKE, variables: { closetId } }).then(
            () => setNotice(t('closetShare.turnedOff')),
            () => setNotice(t('closetShare.turnOffFailed')),
          ),
      },
    ]);
  }

  function body() {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="closet-share-loading" />;
    if (!closet) {
      return (
        <View style={styles.message}>
          <Text color="textSecondary" style={styles.centered}>
            {t(state.kind === 'gone' ? 'closetDetail.gone' : 'closetDetail.loadFailed')}
          </Text>
        </View>
      );
    }
    const photos = coverPhotos(closet.entries.map((entry) => entry.product));
    const sentence = t(role === 'EDITOR' ? 'closetShare.bodyEdit' : 'closetShare.bodyView', { name: NAME_SLOT });
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <View
          style={styles.cover}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID="closet-share-cover"
        >
          {photos.map((url, index) =>
            url ? (
              <Image key={index} source={{ uri: url }} contentFit="cover" style={styles.tile} />
            ) : (
              <View key={index} style={[styles.tile, styles.blank]} />
            ),
          )}
        </View>

        {canEdit(mine) ? (
          <>
            <Text variant="title" accessibilityRole="header" style={[styles.centered, styles.heading]}>
              {t('closetShare.heading')}
            </Text>
            <Text color="textSecondary" style={[styles.centered, styles.body]}>
              {boldParts(sentence, closet.name).map((part, index) =>
                part.bold ? (
                  <Text key={index} color="textSecondary" style={styles.bold}>
                    {part.text}
                  </Text>
                ) : (
                  part.text
                ),
              )}
            </Text>
            <Text variant="label" style={[styles.centered, styles.label]}>
              {t('closetShare.peopleCan')}
            </Text>
            <View
              style={styles.choice}
              accessibilityRole="radiogroup"
              accessibilityLabel={t('closetShare.accessLabel')}
            >
              {(['EDITOR', 'VIEWER'] as const).map((option) => (
                <RadioRow
                  key={option}
                  label={t(option === 'EDITOR' ? 'closetShare.edit' : 'closetShare.view')}
                  checked={role === option}
                  onPress={() => setRole(option)}
                />
              ))}
            </View>
            <Button
              label={t('closetShare.share')}
              icon="send"
              busy={busy}
              disabled={busy || !webBase}
              onPress={() => void share()}
              style={styles.shareButton}
            />
            <Text variant="caption" color="textTertiary" style={[styles.centered, styles.help]}>
              {t('closetShare.shareHelp')}
            </Text>
          </>
        ) : (
          <Text variant="caption" color="textTertiary" style={[styles.centered, styles.viewerNote]}>
            {t('closetShare.viewerNote')}
          </Text>
        )}

        <Text variant="cardTitle" accessibilityRole="header" style={styles.peopleTitle}>
          {t('closetShare.people', { count: closet.members.length })}
        </Text>
        {closet.members.map((member) => {
          const you = member.id === meId;
          const roleLabel = t(`closetShare.role.${member.role}`);
          const pill = PILLS[member.role];
          return (
            <View
              key={member.id}
              style={styles.person}
              accessible
              accessibilityLabel={t('closetShare.member', {
                name: you ? t('closetShare.you', { name: member.firstName }) : member.firstName,
                role: roleLabel,
              })}
            >
              <View style={styles.personLine}>
                <Avatar name={member.firstName} size={36} ringColor="background" />
                <View style={styles.names}>
                  <Text numberOfLines={1} style={[styles.personName, styles.shrink]}>
                    {member.firstName}
                  </Text>
                  {you ? (
                    <Text color="textTertiary" style={[styles.personName, styles.youTag]}>
                      {t('closetShare.youTag')}
                    </Text>
                  ) : null}
                </View>
                <Pill
                  label={roleLabel}
                  tone={pill.tone}
                  icon={pill.icon}
                  style={styles.pill}
                  testID={`closet-share-role-${member.id}`}
                />
              </View>
              <Divider style={styles.divider} />
            </View>
          );
        })}

        {mine === 'OWNER' ? (
          <Pressable accessibilityRole="button" onPress={turnOff} style={styles.turnOff}>
            <Text variant="buttonSmall" color="danger">
              {t('closetShare.turnOff')}
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title={t('closetShare.title')} onBack={onBack} />
      <View style={styles.flex}>{body()}</View>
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

const COVER_DP = 120;
const TILE_GAP_DP = 3;
/** The Turn off text's line (15/600, 18 high) sits in the middle of a 48 touch target. */
const TURN_OFF_TEXT_DP = 18;
const TURN_OFF_GAP_DP = 21;

// S-26, below the 58 header: a 120 cover with 14 corners 22 down (y80), four 58.5 tiles 3 apart;
// "Shop together!" 24/700 16 below; the body 15/400 at 1.4, at most 320 wide, 9 below; the
// choice; Share a 54 button 13 below; the help 13/400 at 1.4, at most 340 wide, 8 below;
// "N people" 18/700 11 below; rows every 57: 8, a 36 avatar, 12, a 1px line; Turn off 15/600
// in rust, its text 21 below the last line.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  flex: { flex: 1 },
  content: { paddingTop: 22, paddingHorizontal: 16, paddingBottom: 24 },
  cover: {
    alignSelf: 'center',
    width: COVER_DP,
    height: COVER_DP,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: TILE_GAP_DP,
    borderRadius: radii.lg,
    overflow: 'hidden',
    backgroundColor: c.background,
  },
  tile: { width: (COVER_DP - TILE_GAP_DP) / 2, height: (COVER_DP - TILE_GAP_DP) / 2 },
  blank: { backgroundColor: c.surface },
  centered: { textAlign: 'center' },
  // The design's "Shop together!" has no tracking, unlike the screen titles.
  heading: { marginTop: 16, letterSpacing: 0 },
  body: { marginTop: 9, alignSelf: 'center', maxWidth: 320 },
  bold: { fontFamily: fontFamily.bold },
  label: { marginTop: 16 },
  choice: { flexDirection: 'row', justifyContent: 'center', gap: 32 },
  shareButton: { marginTop: 13 },
  help: { marginTop: 8, alignSelf: 'center', maxWidth: 340 },
  viewerNote: { marginTop: 16, alignSelf: 'center', maxWidth: 340 },
  peopleTitle: { marginTop: 11, marginBottom: 8, fontFamily: fontFamily.bold },
  person: { paddingTop: 8 },
  personLine: { flexDirection: 'row', alignItems: 'center', minHeight: 36 },
  names: { flex: 1, flexDirection: 'row', alignItems: 'center', marginLeft: 10, marginRight: 12 },
  personName: { fontSize: 16, lineHeight: 20 },
  shrink: { flexShrink: 1 },
  youTag: { marginLeft: 9 },
  pill: { alignSelf: 'center' },
  divider: { marginTop: 12 },
  turnOff: {
    marginTop: TURN_OFF_GAP_DP - (MIN_TOUCH_TARGET_DP - TURN_OFF_TEXT_DP) / 2,
    minHeight: MIN_TOUCH_TARGET_DP,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  placeholder: { height: 260, margin: 16, borderRadius: radii.md, backgroundColor: c.surface },
  message: { flex: 1, justifyContent: 'center', paddingHorizontal: 32 },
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
