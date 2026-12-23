import { Image } from 'expo-image';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text as NativeText, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import {
  AvatarStack,
  Button,
  fontFamily,
  Icon,
  makeStyles,
  Masonry,
  masonryColumnWidth,
  radii,
  Text,
  type MasonryItemInfo,
} from '../../../ui';
import { CLOSETS_MAX, useClosets, type ClosetSummary } from '../api/closets';
import { NewClosetSheet } from '../components/NewClosetSheet';
import { COVER_TILE_GAP, coverLayout, coverPhotos, isShared } from '../domain/closetCard';

export interface ClosetsScreenProps {
  /** Counts each time the tab comes into view; the list is asked for again then. */
  visit: number;
  onOpen: (closetId: string) => void;
}

const PAD = 16;
const COLUMN_GAP = 12;
const ROW_GAP = 20;
const PLUS_DP = 16;
const LOCK_DP = 14;
const NO_PHOTO_DP = 18;
const EMPTY_ICON_DP = 48;
/** The 40-high New closet button keeps the 48 touch target. */
const NEW_SLOP = { top: 4, bottom: 4 };

/**
 * My Closets (S-22): the title, how many with New closet beside it, and two staggered columns of
 * covers (change 10). Each cover is four of the newest pieces' photos, with the closet's name and,
 * for a shared closet, who is in it.
 *
 * Not in the design: the loading, empty and failed states, and the 50-closet limit.
 */
export function ClosetsScreen({ visit, onOpen }: ClosetsScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const { state, refresh } = useClosets();
  const [creating, setCreating] = useState(false);

  // Asked for again each time the tab comes into view; the first visit is the query's own load.
  useEffect(() => {
    if (visit > 1) refresh();
  }, [visit, refresh]);

  const closets = state.kind === 'ready' ? state.closets : [];
  const full = closets.length >= CLOSETS_MAX;

  const renderItem = useCallback(
    ({ item, index, columnWidth }: MasonryItemInfo<ClosetSummary>) => (
      <ClosetCard closet={item} index={index} width={columnWidth} onPress={() => onOpen(item.id)} />
    ),
    [onOpen],
  );

  function body() {
    if (state.kind === 'loading') return <Loading />;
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
          <View style={styles.centeredIcon}>
            <Icon name="bookmark" size={EMPTY_ICON_DP} color="brand" />
          </View>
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
      <Masonry
        data={closets}
        keyExtractor={(closet) => closet.id}
        renderItem={renderItem}
        placement="parity"
        sidePadding={PAD}
        columnGap={COLUMN_GAP}
        rowGap={ROW_GAP}
        contentContainerStyle={styles.grid}
        testID="closets-list"
      />
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text variant="display" accessibilityRole="header">
          {t('closets.title')}
        </Text>
        <View style={styles.countRow}>
          {state.kind === 'ready' ? (
            <Text variant="bodySmall" color="textTertiary" style={styles.count}>
              {t('closets.count', { count: closets.length })}
            </Text>
          ) : null}
          {state.kind === 'ready' && !full ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('closets.new')}
              onPress={() => setCreating(true)}
              hitSlop={NEW_SLOP}
              style={({ pressed }) => [styles.newButton, pressed ? styles.pressed : null]}
            >
              <Icon name="plus" size={PLUS_DP} color="textPrimary" />
              <Text variant="label">{t('closets.new')}</Text>
            </Pressable>
          ) : null}
        </View>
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

/** Two grey covers where the first two closets will be. */
function Loading() {
  const styles = useStyles();
  const { width } = useWindowDimensions();
  const column = masonryColumnWidth(width, PAD, COLUMN_GAP);
  return (
    <View style={[styles.grid, styles.loading]} testID="closets-loading">
      {[0, 1].map((index) => (
        <View key={index} style={[styles.loadingCover, { width: column, height: coverLayout(index, column).height }]} />
      ))}
    </View>
  );
}

interface ClosetCardProps {
  closet: ClosetSummary;
  /** Its place in the list, which sets the cover's height. */
  index: number;
  width: number;
  onPress: () => void;
}

function ClosetCard({ closet, index, width, onPress }: ClosetCardProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const layout = coverLayout(index, width);
  const photos = coverPhotos(closet.items);
  const shared = isShared(closet.members);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('closets.open', { name: closet.name })}
      onPress={onPress}
      style={({ pressed }) => [{ width }, pressed ? styles.pressed : null]}
    >
      <View style={[styles.cover, { height: layout.height }]} testID={`closet-cover-${closet.id}`}>
        <View style={[styles.coverRow, { height: layout.topRow }]}>
          <Tile url={photos[0]} />
          <Tile url={photos[1]} />
        </View>
        <View style={[styles.coverRow, { height: layout.bottomRow }]}>
          <Tile url={photos[2]} />
          <Tile url={photos[3]} />
        </View>
      </View>
      <NativeText style={styles.name} numberOfLines={1}>
        {closet.name}
      </NativeText>
      <View style={styles.meta}>
        {shared ? (
          <AvatarStack
            names={closet.members.map((member) => member.firstName)}
            size={22}
            step={16}
            ringColor="background"
            max={3}
          />
        ) : (
          <Icon name="lock" size={LOCK_DP} color="textTertiary" />
        )}
        <Text variant="bodySmall" color="textTertiary" numberOfLines={1} style={styles.metaText}>
          {t(shared ? 'closets.meta.shared' : 'closets.meta.private', { count: closet.itemCount })}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * One photo of the cover, or a grey tile with an image icon while the closet has fewer than four.
 * Keyed to the photo: a recycled cover shows nothing, not another closet's photo, until it loads.
 */
function Tile({ url }: { url: string | null | undefined }) {
  const styles = useStyles();
  if (url) return <Image source={{ uri: url }} recyclingKey={url} contentFit="cover" style={styles.tile} />;
  return (
    <View style={[styles.tile, styles.blank]} testID="closet-cover-blank">
      <Icon name="image" size={NO_PHOTO_DP} color="textTertiary" />
    </View>
  );
}

// As in S-22: the title 30/700 26 below the top; under it the count 14/400 on the left, centred
// on New closet (40 high, a 1dp grey line, 12 corners, the plus 10 in and the label 14/600 at 32,
// 10 at the end); the grid 14 below, two columns 12 apart with 20 between covers. A cover has 12
// corners and four tiles 3 apart; the name 16/600 sits 10 below it and the meta row, 22 high,
// 2 below that.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  header: { paddingTop: 26, paddingHorizontal: PAD },
  countRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    marginTop: 12,
    gap: 12,
  },
  count: { flexShrink: 1, lineHeight: 17 },
  newButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    // The design's stroke sits inside the box: the padding gives the 1dp border back.
    paddingLeft: 9,
    paddingRight: 9,
    marginLeft: 'auto',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: c.borderButton,
    backgroundColor: c.card,
  },
  pressed: { opacity: 0.85 },
  limit: { paddingHorizontal: PAD, paddingTop: 8 },
  body: { flex: 1 },
  grid: { paddingTop: 14, paddingBottom: 4 },
  loading: { flexDirection: 'row', gap: COLUMN_GAP, paddingHorizontal: PAD },
  loadingCover: { borderRadius: radii.md, backgroundColor: c.surface },
  // The 3dp gaps between the tiles show the screen behind them (S-22: #0E0B09 in dark).
  cover: {
    gap: COVER_TILE_GAP,
    borderRadius: radii.md,
    overflow: 'hidden',
    backgroundColor: c.background,
  },
  coverRow: { flexDirection: 'row', gap: COVER_TILE_GAP },
  tile: { flex: 1, height: '100%' },
  blank: { backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' },
  name: {
    marginTop: 10,
    color: c.textPrimary,
    fontFamily: fontFamily.semibold,
    fontSize: 16,
    lineHeight: 20,
  },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 22, marginTop: 2 },
  metaText: { flexShrink: 1, lineHeight: 17 },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  centeredIcon: { alignSelf: 'center' },
}));
