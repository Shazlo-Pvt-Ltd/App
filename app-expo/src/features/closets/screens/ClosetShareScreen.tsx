import Ionicons from '@expo/vector-icons/Ionicons';
import { useApolloClient, useQuery } from '@apollo/client/react';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily, Text } from '../../../ui';
import { CLOSET_INVITE, CLOSET_INVITE_REVOKE, SHARE_CONFIG, useCloset } from '../api/closet';
import { coverPhotos, initial } from '../domain/closetCard';
import { canEdit, myRole, type ClosetRole } from '../domain/closetDetail';

export interface ClosetShareScreenProps {
  closetId: string;
  onBack: () => void;
}

const BACK_ICON_DP = 24;
const NOTICE_MS = 3_000;
const INVITES_MAX = 10;

type JoinRole = 'EDITOR' | 'VIEWER';

/**
 * Share closet (design screen "ClosetShare"): the cover, who may do what once they join (Edit or
 * View), Share invite link (a new link from Core, through the phone's share menu), the people in
 * it with their roles, and Turn off invite links (the design's "Turn off this link": it turns off
 * every live link of the closet, so it is named for what it does).
 *
 * Owners and editors make links; only the owner turns them off; a viewer sees the people only.
 * The link's token is never logged.
 */
export function ClosetShareScreen({ closetId, onBack }: ClosetShareScreenProps) {
  const { t } = useTranslation();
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
          <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
            {t(state.kind === 'gone' ? 'closetDetail.gone' : 'closetDetail.loadFailed')}
          </Text>
        </View>
      );
    }
    const photos = coverPhotos(closet.entries.map((entry) => entry.product));
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.cover}>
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
            <NativeText style={styles.heading} accessibilityRole="header">
              {t('closetShare.heading')}
            </NativeText>
            <NativeText style={styles.body}>
              {t(role === 'EDITOR' ? 'closetShare.bodyEdit' : 'closetShare.bodyView', { name: closet.name })}
            </NativeText>
            <NativeText style={styles.label}>{t('closetShare.peopleCan')}</NativeText>
            <View
              style={styles.segments}
              accessibilityRole="radiogroup"
              accessibilityLabel={t('closetShare.accessLabel')}
            >
              {(['EDITOR', 'VIEWER'] as const).map((option) => {
                const on = role === option;
                return (
                  <Pressable
                    key={option}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    onPress={() => setRole(option)}
                    style={[styles.segment, on ? styles.segmentOn : null]}
                  >
                    <NativeText style={[styles.segmentText, on ? styles.segmentTextOn : null]}>
                      {t(option === 'EDITOR' ? 'closetShare.edit' : 'closetShare.view')}
                    </NativeText>
                  </Pressable>
                );
              })}
            </View>
            <Button
              label={t('closetShare.share')}
              icon="paper-plane-outline"
              busy={busy}
              disabled={busy || !webBase}
              onPress={() => void share()}
            />
            <NativeText style={styles.help}>{t('closetShare.shareHelp')}</NativeText>
          </>
        ) : (
          <NativeText style={styles.help}>{t('closetShare.viewerNote')}</NativeText>
        )}

        <NativeText style={styles.peopleTitle} accessibilityRole="header">
          {t('closetShare.people', { count: closet.members.length })}
        </NativeText>
        <View>
          {closet.members.map((member) => (
            <View key={member.id} style={styles.person}>
              <View style={[styles.avatar, member.role === 'VIEWER' ? styles.avatarViewer : null]}>
                <NativeText style={[styles.avatarText, member.role === 'VIEWER' ? styles.avatarTextViewer : null]}>
                  {initial(member.firstName)}
                </NativeText>
              </View>
              <NativeText style={styles.personName} numberOfLines={1}>
                {member.id === meId ? t('closetShare.you', { name: member.firstName }) : member.firstName}
              </NativeText>
              <RolePill role={member.role} />
            </View>
          ))}
        </View>

        {mine === 'OWNER' ? (
          <Pressable accessibilityRole="button" onPress={turnOff} style={styles.turnOff}>
            <NativeText style={styles.turnOffText}>{t('closetShare.turnOff')}</NativeText>
          </Pressable>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closetShare.back')}
          onPress={onBack}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {t('closetShare.title')}
        </Text>
      </View>
      <View style={styles.flex}>{body()}</View>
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

function RolePill({ role }: { role: ClosetRole }) {
  const { t } = useTranslation();
  const look =
    role === 'OWNER'
      ? { background: colors.brandSoft, color: colors.brandDeep }
      : role === 'EDITOR'
        ? { background: colors.surface, color: colors.textSecondary }
        : { background: colors.viewerSoft, color: colors.returnText };
  return (
    <View style={[styles.pill, { backgroundColor: look.background }]}>
      {role === 'VIEWER' ? <Ionicons name="eye-outline" size={13} color={look.color} /> : null}
      <NativeText style={[styles.pillText, { color: look.color }]}>{t(`closetShare.role.${role}`)}</NativeText>
    </View>
  );
}

// As in the screen: a 96 cover centred; "Shop together!" 24/700; the body 14; Edit / View a
// segmented control on #F2F2F4 with 12 corners, 40 high, the chosen one white; Share a 52 navy
// button; the help 13; "N people" 19/600; rows 50 high with 40 avatars and role pills 12/600;
// Turn off 14/600 in red.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 12, paddingRight: 8, paddingLeft: 4 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1 },
  content: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 24, gap: 14 },
  cover: {
    alignSelf: 'center',
    width: 96,
    height: 96,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 3,
    borderRadius: 12,
    overflow: 'hidden',
  },
  tile: { width: 46.5, height: 46.5 },
  blank: { backgroundColor: colors.surface },
  heading: {
    color: colors.textPrimary,
    fontFamily: fontFamily.bold,
    fontSize: 24,
    textAlign: 'center',
  },
  body: {
    alignSelf: 'center',
    maxWidth: 320,
    color: colors.textSecondary,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  label: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 13 },
  segments: { flexDirection: 'row', padding: 3, borderRadius: 12, backgroundColor: colors.surface },
  segment: { flex: 1, minHeight: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentOn: {
    backgroundColor: colors.background,
    shadowColor: '#000000',
    shadowOpacity: 0.08,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  segmentText: { color: colors.textSecondary, fontFamily: fontFamily.semibold, fontSize: 14 },
  segmentTextOn: { color: colors.brand },
  help: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13, textAlign: 'center' },
  peopleTitle: { marginTop: 8, color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 19 },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 50,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 999,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarViewer: { backgroundColor: colors.accent },
  avatarText: { color: colors.textOnBrand, fontFamily: fontFamily.semibold, fontSize: 13 },
  avatarTextViewer: { color: colors.brand },
  personName: { flex: 1, color: colors.textPrimary, fontFamily: fontFamily.regular, fontSize: 15 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  pillText: { fontFamily: fontFamily.semibold, fontSize: 12 },
  turnOff: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  turnOffText: { color: colors.danger, fontFamily: fontFamily.semibold, fontSize: 14 },
  placeholder: { height: 260, margin: 16, borderRadius: 12, backgroundColor: colors.surface },
  message: { flex: 1, justifyContent: 'center', paddingHorizontal: 32 },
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
