import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text as NativeText, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily, Text } from '../../../ui';
import { CLOSETS_MAX, useClosets, type ClosetSummary } from '../api/closets';
import { NewClosetSheet } from '../components/NewClosetSheet';
import { coverPhotos, initial, isShared } from '../domain/closetCard';

export interface ClosetsScreenProps {
  /** Counts each time the tab comes into view; the list is asked for again then. */
  visit: number;
  onOpen: (closetId: string) => void;
}

const PAD = 16;
const GAP = 12;
const TILE_GAP = 3;
const AVATARS_SHOWN = 3;
const NEW_ICON_DP = 18;
const LOCK_DP = 14;
const NO_PHOTO_DP = 18;

/**
 * My Closets (design screen "Closets"): how many, New closet, and a two-column grid of covers
 * (the newest pieces' photos), each with its name and, for a shared closet, who is in it.
 *
 * Not in the design: the loading, empty and failed states, and the 50-closet limit.
 */
export function ClosetsScreen({ visit, onOpen }: ClosetsScreenProps) {
  const { t } = useTranslation();
  const { state, refresh } = useClosets();
  const [creating, setCreating] = useState(false);
  const { width } = useWindowDimensions();
  const cover = Math.floor((width - PAD * 2 - GAP) / 2);

  // Asked for again each time the tab comes into view; the first visit is the query's own load.
  useEffect(() => {
    if (visit > 1) refresh();
  }, [visit, refresh]);

  const closets = state.kind === 'ready' ? state.closets : [];
  const full = closets.length >= CLOSETS_MAX;

  function body() {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="closets-loading" />;
    if (state.kind === 'failed') {
      return (
        <View style={styles.message}>
          <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
            {t(state.offline ? 'closets.offline' : 'closets.loadFailed')}
          </Text>
          <Button label={t('closets.tryAgain')} variant="secondary" onPress={state.retry} />
        </View>
      );
    }
    if (closets.length === 0) {
      return (
        <View style={styles.message}>
          <Ionicons name="bookmark-outline" size={48} color={colors.brand} style={styles.centeredIcon} />
          <Text variant="title" style={styles.centered}>
            {t('closets.emptyTitle')}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.centered}>
            {t('closets.emptyBody')}
          </Text>
        </View>
      );
    }
    return (
      <FlatList
        data={closets}
        keyExtractor={(closet) => closet.id}
        numColumns={2}
        columnWrapperStyle={styles.row}
        contentContainerStyle={styles.grid}
        renderItem={({ item }) => <ClosetCard closet={item} size={cover} onPress={() => onOpen(item.id)} />}
      />
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <View style={styles.heading}>
          <NativeText style={styles.title} accessibilityRole="header">
            {t('closets.title')}
          </NativeText>
          {state.kind === 'ready' ? (
            <NativeText style={styles.count}>{t('closets.count', { count: closets.length })}</NativeText>
          ) : null}
        </View>
        {state.kind === 'ready' && !full ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('closets.new')}
            onPress={() => setCreating(true)}
            style={({ pressed }) => [styles.newButton, pressed ? styles.pressed : null]}
          >
            <Ionicons name="add" size={NEW_ICON_DP} color={colors.textPrimary} />
            <NativeText style={styles.newText}>{t('closets.new')}</NativeText>
          </Pressable>
        ) : null}
      </View>
      {full ? (
        <Text variant="caption" color="textSecondary" style={styles.limit}>
          {t('closets.limit', { max: CLOSETS_MAX })}
        </Text>
      ) : null}
      <View style={styles.body}>{body()}</View>
      <NewClosetSheet
        visible={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          onOpen(id);
        }}
        onUnsure={refresh}
        takenNames={closets.map((closet) => closet.name)}
      />
    </SafeAreaView>
  );
}

function ClosetCard({ closet, size, onPress }: { closet: ClosetSummary; size: number; onPress: () => void }) {
  const { t } = useTranslation();
  const tile = (size - TILE_GAP) / 2;
  const photos = coverPhotos(closet.items);
  const shared = isShared(closet.members);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('closets.open', { name: closet.name })}
      onPress={onPress}
      style={({ pressed }) => [{ width: size }, styles.card, pressed ? styles.pressed : null]}
    >
      <View style={[styles.cover, { width: size, height: size }]}>
        {photos.map((url, index) =>
          url ? (
            <Image key={index} source={{ uri: url }} contentFit="cover" style={{ width: tile, height: tile }} />
          ) : (
            <View key={index} style={[styles.blank, { width: tile, height: tile }]}>
              <Ionicons name="image-outline" size={NO_PHOTO_DP} color={colors.textTertiary} />
            </View>
          ),
        )}
      </View>
      <NativeText style={styles.name} numberOfLines={1}>
        {closet.name}
      </NativeText>
      <View style={styles.meta}>
        {shared ? (
          <View style={styles.avatars}>
            {closet.members.slice(0, AVATARS_SHOWN).map((member, index) => (
              <View
                key={member.id}
                style={[
                  styles.avatar,
                  index === 0 ? styles.avatarFirst : null,
                  index > 0 ? styles.avatarOverlap : null,
                ]}
              >
                <NativeText style={styles.avatarText}>{initial(member.firstName)}</NativeText>
              </View>
            ))}
          </View>
        ) : (
          <Ionicons name="lock-closed-outline" size={LOCK_DP} color={colors.textTertiary} />
        )}
        <NativeText style={styles.metaText} numberOfLines={1}>
          {t(shared ? 'closets.meta.shared' : 'closets.meta.private', { count: closet.itemCount })}
        </NativeText>
      </View>
    </Pressable>
  );
}

// As in the screen: the title 30/700 with the count 13 below; New closet outlined, 40 high, 12
// corners, 13/600; two columns 12 apart with 20 between rows; covers square with 12 corners, four
// tiles 3 apart; the name 15/600; the meta 13; avatars 22 across, initials 10/600, overlapping 5.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
    paddingHorizontal: PAD,
    gap: 12,
  },
  heading: { flex: 1, gap: 2 },
  title: { color: colors.textPrimary, fontFamily: fontFamily.bold, fontSize: 30, lineHeight: 36, letterSpacing: -0.6 },
  count: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  newButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderButton,
  },
  newText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 13 },
  pressed: { opacity: 0.85 },
  limit: { paddingHorizontal: PAD, paddingTop: 8 },
  body: { flex: 1 },
  grid: { paddingTop: 16, paddingHorizontal: PAD, paddingBottom: 24, gap: 20 },
  row: { gap: GAP },
  card: { gap: 6 },
  cover: { flexDirection: 'row', flexWrap: 'wrap', gap: TILE_GAP, borderRadius: 12, overflow: 'hidden' },
  blank: { backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  name: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  avatars: { flexDirection: 'row' },
  avatar: {
    width: 22,
    height: 22,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.background,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarFirst: { backgroundColor: colors.brandDeep },
  avatarOverlap: { marginLeft: -5 },
  avatarText: { color: colors.textOnBrand, fontFamily: fontFamily.semibold, fontSize: 10 },
  metaText: { flex: 1, color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  placeholder: { height: 200, margin: PAD, borderRadius: 12, backgroundColor: colors.surface },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  centeredIcon: { alignSelf: 'center' },
});
